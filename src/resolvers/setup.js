/**
 * Backend for the admin setup page (Jira settings > Apps > Agent Receipts).
 *
 * Shows the web trigger URL and whether an ingest token exists, creates or replaces the token,
 * lists recent sends, and replays a recorded Claude Code session through the real web trigger
 * so a reviewer can watch the whole path work without installing anything.
 *
 * Only Jira admins can open an admin page, and the resolver checks the Administer Jira
 * permission again before changing the token or replaying.
 */

import Resolver from "@forge/resolver";
import api, { route, webTrigger, fetch } from "@forge/api";
import { getToken, rotateToken } from "../token.js";
import { latestReplay, recentIngests } from "../store.js";
import { canView } from "../jira.js";
import recorded, { followUp } from "../demo/recorded-session.js";

const resolver = new Resolver();
const ISSUE_KEY = /^[A-Z][A-Z0-9_]{1,9}-[1-9][0-9]{0,8}$/;

async function isAdmin() {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return false;
  const body = await res.json();
  return body?.permissions?.ADMINISTER?.havePermission === true;
}

resolver.define("getSetup", async () => {
  // The admin page is only shown to admins, but resolvers are callable on their own: check again.
  if (!(await isAdmin())) return { error: "Only Jira admins can open the Agent Receipts setup." };
  return {
    url: await webTrigger.getUrl("receipt-ingest"),
    hasToken: Boolean(await getToken()),
    recent: await recentIngests(15),
    recorded: { startedAt: recorded.startedAt, testsTotal: recorded.testsTotal, filesTotal: recorded.filesTotal },
    followUp: { testsTotal: followUp.testsTotal },
    // The newest first-part replay, if its follow-up has not been sent yet.
    lastReplay: await latestReplay().then((r) => (r && r.testsTotal < followUp.testsTotal ? { issueKey: r.issueKey } : null)),
  };
});

resolver.define("rotateToken", async () => {
  if (!(await isAdmin())) return { error: "Only Jira admins can create the ingest token." };
  return { token: await rotateToken() };
});

/**
 * Sends the recorded session to the web trigger exactly as the hook would: same URL, same token
 * header, same body shape. Only the work item key and the session id are changed, so each first replay
 * becomes its own receipt on the chosen work item.
 */
resolver.define("replay", async ({ payload }) => {
  if (!(await isAdmin())) return { error: "Only Jira admins can replay a session." };
  const issueKey = String(payload?.issueKey ?? "").trim().toUpperCase();
  if (!ISSUE_KEY.test(issueKey)) return { error: "Enter a work item key like PAY-7." };
  if (!(await canView(issueKey))) return { error: `You cannot open ${issueKey}, or it does not exist.` };
  const token = await getToken();
  if (!token) return { error: "Create the ingest token first." };

  // The follow-up continues the newest replay on this work item: same session id, so the web
  // trigger replaces that receipt, as it does when the real hook sends again after a later turn.
  let sessionId = `replay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let source = recorded;
  if (payload?.part === "followUp") {
    const last = await latestReplay(issueKey);
    if (!last) return { error: `Send the recorded session to ${issueKey} first.` };
    sessionId = last.sessionId;
    source = followUp;
  }
  const body = { ...source, issueKey, sessionId };
  const url = await webTrigger.getUrl("receipt-ingest");
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, response: text.slice(0, 500), sent: body };
});

export const handler = resolver.getDefinitions();
