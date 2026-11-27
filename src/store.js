/**
 * Storage in Forge SQL.
 *
 * receipts    one row per agent session. The hook sends the whole session each time, so a new send
 *             replaces the row (same session id) instead of adding one.
 * approvals   one row per "Approve" click. It remembers the Jira comment that records who approved
 *             and the digest of the receipt they saw. The approver's identity lives in Jira (the
 *             comment author), not here: this app stores no account ids.
 * ingest_log  the last few accepted or refused sends, for the setup page. No receipt content.
 */

import { sql } from "@forge/sql";

const MIGRATIONS = [
  [
    "v001_receipts",
    `CREATE TABLE IF NOT EXISTS receipts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      session_id VARCHAR(80) NOT NULL UNIQUE,
      issue_key VARCHAR(24) NOT NULL,
      project_key VARCHAR(12) NOT NULL,
      payload MEDIUMTEXT NOT NULL,
      digest CHAR(64) NOT NULL,
      first_received_at VARCHAR(32) NOT NULL,
      received_at VARCHAR(32) NOT NULL,
      updates INT NOT NULL DEFAULT 1,
      INDEX idx_issue (issue_key),
      INDEX idx_project (project_key)
    )`,
  ],
  [
    "v002_approvals",
    `CREATE TABLE IF NOT EXISTS approvals (
      id INT AUTO_INCREMENT PRIMARY KEY,
      receipt_id INT NOT NULL,
      issue_key VARCHAR(24) NOT NULL,
      comment_id VARCHAR(32) NOT NULL,
      digest CHAR(64) NOT NULL,
      approved_at VARCHAR(32) NOT NULL,
      INDEX idx_receipt (receipt_id)
    )`,
  ],
  [
    "v003_ingest_log",
    `CREATE TABLE IF NOT EXISTS ingest_log (
      id INT AUTO_INCREMENT PRIMARY KEY,
      at VARCHAR(32) NOT NULL,
      status INT NOT NULL,
      reason VARCHAR(200) NOT NULL,
      issue_key VARCHAR(24) NULL,
      session_id VARCHAR(80) NULL
    )`,
  ],
];

let ready = null;

/**
 * Creates the tables once per function instance. Every statement is CREATE TABLE IF NOT EXISTS,
 * so they run directly instead of through Forge's migration runner: after an uninstall and
 * reinstall on 2026-11-27 the runner's own record said the migrations had run while the tables
 * were gone ("Table ... ingest_log doesn't exist"), and it never created them again.
 */
export function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      for (const [, ddl] of MIGRATIONS) await sql.executeDDL(ddl);
    })().catch((e) => {
      ready = null; // try again on the next call instead of failing for the life of the instance
      throw e;
    });
  }
  return ready;
}

const fromDb = (r) => ({
  id: Number(r.id),
  sessionId: r.session_id,
  issueKey: r.issue_key,
  projectKey: r.project_key,
  receipt: JSON.parse(r.payload),
  digest: r.digest,
  firstReceivedAt: r.first_received_at,
  receivedAt: r.received_at,
  updates: Number(r.updates),
});

/** The work item a session's receipt is attached to, or null for a new session. */
export async function issueOfSession(sessionId) {
  await ensureSchema();
  const res = await sql.prepare("SELECT issue_key FROM receipts WHERE session_id = ?").bindParams(sessionId).execute();
  return res.rows[0] ? res.rows[0].issue_key : null;
}

/**
 * Inserts the receipt for a new session, or replaces the stored one for a known session.
 * A session stays on the work item it first reported to: the update only matches a row with the
 * same session id AND the same work item, so a later send cannot move an approved receipt onto
 * another work item (ingest.js refuses that case before getting here). Returns the row id.
 */
export async function upsertReceipt({ receipt, projectKey, digest, now }) {
  await ensureSchema();
  const existing = await issueOfSession(receipt.sessionId);
  if (existing === null) {
    await sql
      .prepare(
        `INSERT INTO receipts (session_id, issue_key, project_key, payload, digest, first_received_at, received_at, updates)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
      )
      .bindParams(receipt.sessionId, receipt.issueKey, projectKey, JSON.stringify(receipt), digest, now, now)
      .execute();
  } else {
    if (existing !== receipt.issueKey) throw new Error("session belongs to another work item");
    await sql
      .prepare("UPDATE receipts SET payload = ?, digest = ?, received_at = ?, updates = updates + 1 WHERE session_id = ? AND issue_key = ?")
      .bindParams(JSON.stringify(receipt), digest, now, receipt.sessionId, receipt.issueKey)
      .execute();
  }
  const res = await sql.prepare("SELECT id FROM receipts WHERE session_id = ?").bindParams(receipt.sessionId).execute();
  return Number(res.rows[0].id);
}

export async function receiptsForIssue(issueKey) {
  await ensureSchema();
  const res = await sql.prepare("SELECT * FROM receipts WHERE issue_key = ? ORDER BY id DESC LIMIT 50").bindParams(issueKey).execute();
  return res.rows.map(fromDb);
}

export async function receiptsForProject(projectKey, limit = 200) {
  await ensureSchema();
  const res = await sql
    .prepare(`SELECT * FROM receipts WHERE project_key = ? ORDER BY id DESC LIMIT ${safeLimit(limit, 500)}`)
    .bindParams(projectKey)
    .execute();
  return res.rows.map(fromDb);
}

/**
 * The newest receipt the setup page's replay created (session ids starting with "replay-"),
 * optionally on one work item. The follow-up replay continues that session.
 */
export async function latestReplay(issueKey = null) {
  await ensureSchema();
  const q = issueKey
    ? sql.prepare("SELECT session_id, issue_key, payload FROM receipts WHERE session_id LIKE 'replay-%' AND issue_key = ? ORDER BY id DESC LIMIT 1").bindParams(issueKey)
    : sql.prepare("SELECT session_id, issue_key, payload FROM receipts WHERE session_id LIKE 'replay-%' ORDER BY id DESC LIMIT 1");
  const res = await q.execute();
  const r = res.rows[0];
  return r ? { sessionId: r.session_id, issueKey: r.issue_key, testsTotal: JSON.parse(r.payload).testsTotal } : null;
}

export async function receiptById(id) {
  await ensureSchema();
  const res = await sql.prepare("SELECT * FROM receipts WHERE id = ?").bindParams(id).execute();
  return res.rows[0] ? fromDb(res.rows[0]) : null;
}

export async function addApproval({ receiptId, issueKey, commentId, digest, now }) {
  await ensureSchema();
  await sql
    .prepare("INSERT INTO approvals (receipt_id, issue_key, comment_id, digest, approved_at) VALUES (?, ?, ?, ?, ?)")
    .bindParams(receiptId, issueKey, commentId, digest, now)
    .execute();
}

/** All approvals for the given receipts, newest first. */
export async function approvalsFor(receiptIds) {
  if (receiptIds.length === 0) return [];
  await ensureSchema();
  const marks = receiptIds.map(() => "?").join(",");
  const res = await sql
    .prepare(`SELECT * FROM approvals WHERE receipt_id IN (${marks}) ORDER BY id DESC`)
    .bindParams(...receiptIds)
    .execute();
  return res.rows.map((r) => ({
    receiptId: Number(r.receipt_id),
    issueKey: r.issue_key,
    commentId: r.comment_id,
    digest: r.digest,
    approvedAt: r.approved_at,
  }));
}

const LOG_KEEP = 50;

/**
 * LIMIT cannot take a bound parameter in Forge SQL ("Incorrect arguments to LIMIT"), so the
 * number is written into the statement. It is forced to a small positive integer first, so
 * nothing but digits can ever reach the SQL text.
 */
function safeLimit(n, max) {
  const v = Math.trunc(Number(n));
  return Number.isSafeInteger(v) && v > 0 ? Math.min(v, max) : 1;
}

export async function logIngest({ at, status, reason, issueKey = null, sessionId = null }) {
  await ensureSchema();
  await sql
    .prepare("INSERT INTO ingest_log (at, status, reason, issue_key, session_id) VALUES (?, ?, ?, ?, ?)")
    .bindParams(at, status, String(reason).slice(0, 200), issueKey, sessionId)
    .execute();
  // Keep the log short. Only the log is ever trimmed; receipts are kept.
  await sql
    .prepare(`DELETE FROM ingest_log WHERE id < (SELECT min_id FROM (SELECT MIN(id) AS min_id FROM (SELECT id FROM ingest_log ORDER BY id DESC LIMIT ${safeLimit(LOG_KEEP, 500)}) AS t) AS m)`)
    .execute();
}

export async function recentIngests(limit = 15) {
  await ensureSchema();
  const res = await sql.prepare(`SELECT * FROM ingest_log ORDER BY id DESC LIMIT ${safeLimit(limit, 50)}`).execute();
  return res.rows.map((r) => ({ at: r.at, status: Number(r.status), reason: r.reason, issueKey: r.issue_key, sessionId: r.session_id }));
}
