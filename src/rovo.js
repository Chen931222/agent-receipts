/**
 * Rovo agent actions. Both are read-only (actionVerb GET), and every judgement in the answer
 * (did the last test run pass, is the approval current) is computed by code from the stored
 * receipts. Rovo only puts the returned JSON into sentences.
 *
 * Inputs are not trusted for authorization: each action checks, as the asking user, that they can
 * open the work item or the project before returning anything about it.
 */

import { canBrowseProject, canView, statusesAsUser } from "./jira.js";
import { issueReceipts, liveApprovals } from "./details.js";
import { receiptsForProject } from "./store.js";
import { runText, summary, verdict } from "./receipt/view.js";

const KEY = /^[A-Z][A-Z0-9_]{1,9}-[1-9][0-9]{0,8}$/;
const PROJECT = /^[A-Z][A-Z0-9_]{1,9}$/;

/** "What did the agent do on PAY-7, and did the tests pass?" */
export async function getReceipts(payload) {
  const issueKey = String(payload?.issueKey ?? "").trim().toUpperCase();
  if (!KEY.test(issueKey)) return { error: "Give a work item key like PAY-7." };
  if (!(await canView(issueKey))) return { error: `No work item ${issueKey} that you can open.` };
  const receipts = await issueReceipts(issueKey);
  if (receipts.length === 0) return { issueKey, receipts: [], note: "No agent sessions have reported on this work item." };
  return {
    issueKey,
    receipts: receipts.map((r) => ({
      receipt: r.label,
      verdict: r.verdict.text,
      tool: `${r.tool}${r.toolVersion ? " " + r.toolVersion : ""}`,
      models: r.models,
      when: { started: r.startedAt, lastActivity: r.lastActivityAt, minutes: r.minutes },
      filesChanged: r.filesTotal,
      files: r.files.slice(0, 20).map((f) => f.path),
      testRuns: r.runs.map((t) => ({ command: t.command, result: t.text, at: t.at })),
      outputTokens: r.tokens.output,
      approval: r.approval === "approved" ? `approved by ${r.approvedBy}` : r.approval === "changed" ? `approved by ${r.approvedBy}, but the session changed afterwards` : "not approved",
    })),
  };
}

/**
 * "Which PAY work items are done but their agent's last test run failed, or nobody approved it?"
 * Looks at the latest receipt per work item in the project.
 */
export async function findUnverified(payload) {
  const projectKey = String(payload?.projectKey ?? "").trim().toUpperCase();
  if (!PROJECT.test(projectKey)) return { error: "Give a project key like PAY." };
  if (!(await canBrowseProject(projectKey))) return { error: `No project ${projectKey} that you can open.` };

  const rows = await receiptsForProject(projectKey);
  // Latest receipt per work item (rows come newest first).
  const latest = new Map();
  for (const row of rows) if (!latest.has(row.issueKey)) latest.set(row.issueKey, row);
  // Only work items the user can see take part; the rest are not even counted.
  const statuses = await statusesAsUser([...latest.keys()]);
  const visible = [...latest.values()].filter((row) => statuses.has(row.issueKey));
  const approvals = await liveApprovals(visible);

  const items = visible.map((row) => {
    const s = summary(row, approvals.get(row.id) || null);
    const st = statuses.get(row.issueKey);
    return {
      issueKey: row.issueKey,
      summary: st.summary,
      status: st.status,
      done: st.category === "done",
      receipt: s.label,
      verdict: verdict(s).text,
      lastTest: s.tests.last ? { command: s.tests.last.command, result: runText(s.tests.last) } : null,
      approval: s.approval,
    };
  });
  const needsLook = items.filter((i) => i.verdict !== "Tests passed, approved");
  // Done work items with a problem first: those are the ones that slipped through.
  needsLook.sort((a, b) => Number(b.done) - Number(a.done) || a.issueKey.localeCompare(b.issueKey));
  return { projectKey, checked: items.length, needsLook };
}
