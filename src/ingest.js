/**
 * The web trigger the Claude Code hook posts receipts to.
 *
 * The URL is reachable from the internet, so every request must carry the ingest token from the
 * setup page (Authorization: Bearer ...). The token is compared in constant time, the body is
 * size-limited and validated field by field (validate.js), and the work item must exist on this
 * site before anything is stored.
 *
 * `handleIngest` takes its dependencies as arguments so tests can run it without Forge.
 */

import { timingSafeEqual, createHash } from "node:crypto";
import { LIMITS, validateReceipt } from "./receipt/validate.js";
import { digest } from "./receipt/view.js";

const json = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": ["application/json"] },
  body: JSON.stringify(body),
});

/** Header lookup; Forge passes headers as lower-cased names with arrays of values. */
function header(request, name) {
  const h = request.headers || {};
  const v = h[name] ?? h[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
}

/** Constant-time comparison of two strings (hashed first so lengths match). */
export function sameToken(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * @param {object} request  Forge web trigger request
 * @param {object} deps
 * @param {() => Promise<string|null>} deps.getToken
 * @param {(issueKey: string) => Promise<string|null>} deps.projectOf   project key, or null when the work item does not exist
 * @param {(row: object) => Promise<number>} deps.upsert
 * @param {(entry: object) => Promise<void>} deps.log
 * @param {() => string} deps.now
 */
export async function handleIngest(request, deps) {
  const now = deps.now();
  const refuse = async (status, reason, extra = {}) => {
    await deps.log({ at: now, status, reason, ...extra }).catch(() => {});
    return json(status, { ok: false, error: reason });
  };

  if (request.method && request.method !== "POST") return refuse(405, "Use POST.");

  const expected = await deps.getToken();
  if (!expected) return refuse(503, "No ingest token yet. An admin creates one on the Agent Receipts setup page.");
  const auth = header(request, "authorization") || "";
  const given = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!sameToken(given, expected)) return refuse(401, "Missing or wrong ingest token.");

  const raw = typeof request.body === "string" ? request.body : "";
  if (Buffer.byteLength(raw, "utf8") > LIMITS.bodyBytes) return refuse(413, `Body over ${LIMITS.bodyBytes} bytes.`);
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return refuse(400, "Body is not valid JSON.");
  }

  const checked = validateReceipt(body);
  if (!checked.ok) return refuse(400, checked.errors.join("; "));
  const receipt = checked.receipt;

  // A session stays on the work item it first reported to. Moving it would carry an approval made
  // on one work item over to another; a session that really moved to new work starts a new one.
  const attachedTo = await deps.issueOfSession(receipt.sessionId);
  if (attachedTo && attachedTo !== receipt.issueKey) {
    return refuse(409, "This session already reports to another work item. Start a new session for new work.", { sessionId: receipt.sessionId });
  }

  const projectKey = await deps.projectOf(receipt.issueKey);
  if (!projectKey) return refuse(404, `Work item ${receipt.issueKey} not found on this site.`, { issueKey: receipt.issueKey, sessionId: receipt.sessionId });

  const id = await deps.upsert({ receipt, projectKey, digest: digest(receipt), now });
  await deps.log({ at: now, status: 200, reason: `Stored as AR-${id}`, issueKey: receipt.issueKey, sessionId: receipt.sessionId }).catch(() => {});
  return json(200, { ok: true, receipt: `AR-${id}`, issueKey: receipt.issueKey });
}
