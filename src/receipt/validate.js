/**
 * Checks a receipt posted to the web trigger before anything is stored.
 *
 * The web trigger URL is reachable from the internet, so the body is treated as untrusted:
 * every field is checked for type and size, unknown fields are dropped, and the stored copy is
 * rebuilt from the checked values only. Anything that does not fit is refused with a reason the
 * hook prints for the developer.
 */

export const LIMITS = {
  bodyBytes: 64 * 1024,
  files: 200,
  tests: 50,
  models: 10,
  path: 300,
  command: 160,
  text: 120,
};

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{1,9}-[1-9][0-9]{0,8}$/;
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{7,79}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

/**
 * @param {unknown} body  parsed JSON
 * @returns {{ ok: true, receipt: object } | { ok: false, errors: string[] }}
 */
export function validateReceipt(body) {
  const errors = [];
  const need = (cond, msg) => {
    if (!cond) errors.push(msg);
    return cond;
  };
  if (!need(body && typeof body === "object" && !Array.isArray(body), "body must be a JSON object")) {
    return { ok: false, errors };
  }
  const b = body;

  need(b.v === 1, "v must be 1");
  need(b.tool === "claude-code", "tool must be claude-code");
  need(typeof b.sessionId === "string" && SESSION_ID.test(b.sessionId), "sessionId must be 8-80 letters, digits, dot, dash or underscore");
  need(typeof b.issueKey === "string" && ISSUE_KEY.test(b.issueKey), "issueKey must look like PAY-12");
  need(isIsoOrNull(b.startedAt), "startedAt must be an ISO time in UTC");
  need(isIsoOrNull(b.lastActivityAt), "lastActivityAt must be an ISO time in UTC");
  need(Array.isArray(b.models) && b.models.length <= LIMITS.models, `models must be a list of at most ${LIMITS.models}`);
  need(Array.isArray(b.files) && b.files.length <= LIMITS.files, `files must be a list of at most ${LIMITS.files}`);
  need(Array.isArray(b.tests) && b.tests.length <= LIMITS.tests, `tests must be a list of at most ${LIMITS.tests}`);
  need(b.commands && typeof b.commands === "object", "commands must be an object");
  if (errors.length) return { ok: false, errors };

  const models = [];
  for (const m of b.models) {
    if (!need(m && typeof m.model === "string" && m.model.length <= LIMITS.text, "each model needs a name")) break;
    models.push({
      model: m.model,
      input: count(m.input),
      output: count(m.output),
      cacheRead: count(m.cacheRead),
      cacheWrite: count(m.cacheWrite),
      messages: count(m.messages),
    });
  }

  const files = [];
  for (const f of b.files) {
    const ok =
      f &&
      typeof f.path === "string" &&
      f.path.length > 0 &&
      f.path.length <= LIMITS.path &&
      // Relative paths inside the repository only: no drive letters, no leading slash, no "..".
      !/^([A-Za-z]:|[\\/])/.test(f.path) &&
      !f.path.split(/[\\/]/).includes("..");
    if (!need(ok, "each file path must be relative to the repository and at most 300 characters")) break;
    files.push({ path: f.path, edits: Math.max(1, count(f.edits)) });
  }

  const tests = [];
  for (const t of b.tests) {
    const ok =
      t &&
      typeof t.command === "string" &&
      t.command.length > 0 &&
      t.command.length <= LIMITS.command &&
      (t.passed === true || t.passed === false || t.passed === null) &&
      isIsoOrNull(t.at);
    if (!need(ok, "each test needs a command (at most 160 characters), passed true/false/null and an ISO time")) break;
    const counts = t.counts && typeof t.counts === "object" ? { passed: count(t.counts.passed), failed: count(t.counts.failed) } : null;
    tests.push({
      command: t.command,
      passed: t.passed,
      counts,
      source: ["summary", "exit", "unknown"].includes(t.source) ? t.source : t.passed === null ? "unknown" : "exit",
      chained: t.chained === true,
      at: t.at ?? null,
    });
  }
  if (errors.length) return { ok: false, errors };

  return {
    ok: true,
    receipt: {
      v: 1,
      tool: "claude-code",
      toolVersion: shortText(b.toolVersion),
      sessionId: b.sessionId,
      issueKey: b.issueKey,
      branch: shortText(b.branch),
      startedAt: b.startedAt ?? null,
      lastActivityAt: b.lastActivityAt ?? null,
      models,
      files,
      filesTotal: Math.max(files.length, count(b.filesTotal)),
      filesOutsideRepo: count(b.filesOutsideRepo),
      commands: { total: count(b.commands.total), failed: count(b.commands.failed) },
      tests,
      testsTotal: Math.max(tests.length, count(b.testsTotal)),
    },
  };
}

function isIsoOrNull(v) {
  return v === null || v === undefined || (typeof v === "string" && ISO.test(v));
}

function count(n) {
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

function shortText(v) {
  return typeof v === "string" && v.length > 0 ? v.slice(0, LIMITS.text) : null;
}
