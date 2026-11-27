/**
 * Turns a stored receipt into what the panel and the Rovo agent show.
 *
 * Everything here is plain code over the stored numbers: the panel and Rovo both say the same
 * thing about a receipt because they both read it from here.
 */

import { createHash } from "node:crypto";

/**
 * A fingerprint of the receipt's content. An approval remembers the fingerprint it approved;
 * when the session goes on and the receipt changes, the approval is shown as out of date.
 */
export function digest(receipt) {
  return createHash("sha256").update(canonical(receipt)).digest("hex");
}

/** JSON with object keys sorted, so the same content always gives the same text. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * What the tests say, judged by the last run, because that is the state the work was left in.
 * "none": no test command ran. "passing"/"failing": the last run's result.
 * "unknown": the last run's output had no summary line, and a later step on the same command line
 * (a pipe, `||`, `;`) decided the exit status.
 */
export function testState(receipt) {
  const runs = receipt.tests || [];
  if (runs.length === 0) return { state: "none", runs: 0, failedRuns: 0, last: null };
  const last = runs[runs.length - 1];
  return {
    state: last.passed === true ? "passing" : last.passed === false ? "failing" : "unknown",
    runs: receipt.testsTotal || runs.length,
    failedRuns: runs.filter((t) => t.passed === false).length,
    last,
  };
}

/** How one run reads in words: "14 failed, 3 passed" when counts exist, else the outcome. */
export function runText(t) {
  if (t.counts) return `${t.counts.failed} failed, ${t.counts.passed} passed`;
  if (t.passed === true) return "passed (exit status)";
  if (t.passed === false) return "failed (exit status)";
  return "result unknown: a later step decided the exit status, no summary line";
}

/** Token totals over all models. */
export function tokenTotals(receipt) {
  const t = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const m of receipt.models || []) {
    t.input += m.input;
    t.output += m.output;
    t.cacheRead += m.cacheRead;
    t.cacheWrite += m.cacheWrite;
  }
  return t;
}

/** Minutes between the first and the last activity, or null when either is missing. */
export function minutes(receipt) {
  if (!receipt.startedAt || !receipt.lastActivityAt) return null;
  const ms = Date.parse(receipt.lastActivityAt) - Date.parse(receipt.startedAt);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 60000) : null;
}

/**
 * Approval status for a receipt.
 * @param {string} currentDigest   digest of the receipt as stored now
 * @param {{ digest: string } | null} approval  the latest approval, if its Jira comment still exists
 */
export function approvalState(currentDigest, approval) {
  if (!approval) return "unapproved";
  return approval.digest === currentDigest ? "approved" : "changed";
}

/**
 * Whether an "Approve" click may be recorded. The panel sends back the digest of the receipt it
 * showed; if the session sent a newer receipt in the meantime, the reviewer has not seen it, so
 * the approval is refused rather than attached to content nobody looked at.
 * @returns {string|null} an error message, or null when the approval may go ahead
 */
export function approvalProblem(row, issueKey, seenDigest) {
  if (!row || row.issueKey !== issueKey) return "That receipt is not on this work item.";
  if (typeof seenDigest !== "string" || seenDigest !== row.digest) {
    return "This receipt changed while you were looking at it. Reload the panel, review it again, then approve.";
  }
  return null;
}

/** A compact, model-free summary used by the panel header and the Rovo actions. */
export function summary(row, approval) {
  const r = row.receipt;
  const tests = testState(r);
  return {
    id: row.id,
    label: `AR-${row.id}`,
    digest: row.digest,
    issueKey: r.issueKey,
    sessionId: r.sessionId,
    tool: r.tool,
    toolVersion: r.toolVersion,
    branch: r.branch,
    startedAt: r.startedAt,
    lastActivityAt: r.lastActivityAt,
    minutes: minutes(r),
    models: r.models.map((m) => m.model),
    tokens: tokenTotals(r),
    filesTotal: r.filesTotal,
    filesOutsideRepo: r.filesOutsideRepo,
    commands: r.commands,
    tests,
    updates: row.updates,
    receivedAt: row.receivedAt,
    approval: approvalState(row.digest, approval),
  };
}

/**
 * The one-line verdict a reviewer reads first. Order matters: a failing last run outranks
 * everything, then missing tests, then whether a person has signed off on this exact content.
 */
export function verdict(s) {
  if (s.tests.state === "failing") return { tone: "danger", text: "Last test run failed" };
  if (s.tests.state === "none") return { tone: "warning", text: "No tests were run" };
  if (s.tests.state === "unknown") return { tone: "warning", text: "Last test result unknown" };
  if (s.approval === "changed") return { tone: "warning", text: "Changed after approval" };
  if (s.approval === "approved") return { tone: "success", text: "Tests passed, approved" };
  return { tone: "info", text: "Tests passed, not yet approved" };
}
