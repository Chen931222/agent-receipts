/**
 * Loads receipts with their approval state, for the panel and for Rovo.
 *
 * An approval counts only while its Jira comment still exists and the viewer can read it. The
 * approver's name comes from that comment, so the app never stores who approved.
 */

import { approvalsFor, receiptsForIssue } from "./store.js";
import { getComment } from "./jira.js";
import { runText, summary, verdict } from "./receipt/view.js";

/** Latest approval per receipt whose comment is still readable, with the author's name. */
export async function liveApprovals(rows) {
  const all = await approvalsFor(rows.map((r) => r.id));
  const latest = new Map();
  for (const a of all) if (!latest.has(a.receiptId)) latest.set(a.receiptId, a);
  const out = new Map();
  await Promise.all(
    [...latest.values()].map(async (a) => {
      const c = await getComment(a.issueKey, a.commentId);
      if (c) out.set(a.receiptId, { ...a, author: c.author });
    }),
  );
  return out;
}

/** Everything the panel shows for one work item. */
export async function issueReceipts(issueKey) {
  const rows = await receiptsForIssue(issueKey);
  const approvals = await liveApprovals(rows);
  return rows.map((row) => {
    const a = approvals.get(row.id) || null;
    const s = summary(row, a);
    return {
      ...s,
      verdict: verdict(s),
      approvedBy: a && s.approval !== "unapproved" ? a.author : null,
      approvedAt: a ? a.approvedAt : null,
      files: row.receipt.files,
      // `tests` (from summary) is the state of the tests; `runs` is the list of test runs.
      runs: row.receipt.tests.map((t) => ({ ...t, text: runText(t) })),
      modelsDetail: row.receipt.models,
    };
  });
}
