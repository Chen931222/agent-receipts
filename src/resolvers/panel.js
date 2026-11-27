/**
 * Backend for the work item panel: list the receipts on this work item, and approve one.
 *
 * Approving posts a comment on the work item as the person who clicked, so Jira records who
 * approved and when. The app keeps the comment id and the digest of the receipt they saw.
 */

import Resolver from "@forge/resolver";
import { canView, addComment } from "../jira.js";
import { issueReceipts } from "../details.js";
import { addApproval, receiptById } from "../store.js";
import { approvalProblem, runText, testState, tokenTotals } from "../receipt/view.js";

const resolver = new Resolver();

resolver.define("getPanel", async ({ context }) => {
  const issueKey = context.extension.issue.key;
  if (!(await canView(issueKey))) return { error: `You cannot open ${issueKey}.` };
  return { issueKey, receipts: await issueReceipts(issueKey) };
});

/** The comment text: what was approved, in words a reviewer can check against the panel. */
function approvalComment(row) {
  const r = row.receipt;
  const t = testState(r);
  const tok = tokenTotals(r);
  const tests =
    t.state === "none" ? "no tests were run" : `${t.runs} test run${t.runs === 1 ? "" : "s"}, last one: ${runText(t.last)} (${t.last.command})`;
  // The session id is not written here: comments are widely visible, and the id is what a later
  // send uses to update the receipt.
  const line = `Approved agent receipt AR-${row.id}: ${r.filesTotal} file${r.filesTotal === 1 ? "" : "s"} changed, ${tests}, ${tok.output.toLocaleString("en-US")} output tokens.`;
  return { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: line }] }] };
}

resolver.define("approve", async ({ payload, context }) => {
  const issueKey = context.extension.issue.key;
  const id = Number(payload?.receiptId);
  if (!Number.isSafeInteger(id)) return { error: "Unknown receipt." };
  const row = await receiptById(id);
  // The receipt must belong to the work item this panel is on (ids from the browser are not
  // trusted), and must be the exact version the reviewer saw.
  // Permission first: nothing about this work item is returned to someone who cannot open it.
  if (!(await canView(issueKey))) return { error: `You cannot open ${issueKey}.` };
  const problem = approvalProblem(row, issueKey, payload?.digest);
  if (problem) return { error: problem, issueKey, receipts: await issueReceipts(issueKey) };
  const commentId = await addComment(issueKey, approvalComment(row));
  await addApproval({ receiptId: id, issueKey, commentId, digest: row.digest, now: new Date().toISOString() });
  return { issueKey, receipts: await issueReceipts(issueKey) };
});

export const handler = resolver.getDefinitions();
