/**
 * The few Jira REST calls the app makes.
 *
 * asUser() calls carry the viewer's permissions, so Jira itself decides what they may see.
 * The only asApp() call is in the web trigger, which has no user: it checks that a work item
 * exists before a receipt is stored against it, and reads nothing else.
 */

import api, { route } from "@forge/api";

const JSON_HEADERS = { Accept: "application/json" };

/** True when the current user can open the work item (Jira answers 404 otherwise). */
export async function canView(issueKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`, { headers: JSON_HEADERS });
  return res.ok;
}

/** Project key of a work item, as the app. Null when it does not exist. Used by the web trigger. */
export async function projectOfAsApp(issueKey) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=project`, { headers: JSON_HEADERS });
  if (!res.ok) return null;
  const body = await res.json();
  return body?.fields?.project?.key ?? null;
}

/** Posts a comment as the current user and returns its id. */
export async function addComment(issueKey, adf) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: "POST",
    headers: { ...JSON_HEADERS, "Content-Type": "application/json" },
    body: JSON.stringify({ body: adf }),
  });
  if (!res.ok) throw new Error(`Jira refused the comment (${res.status}).`);
  const body = await res.json();
  return String(body.id);
}

/**
 * Reads a comment as the current user. Returns { author, created } or null when the comment is gone
 * or the user cannot see it (for example a restricted comment).
 */
export async function getComment(issueKey, commentId) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment/${commentId}`, { headers: JSON_HEADERS });
  if (!res.ok) return null;
  const c = await res.json();
  return { author: c?.author?.displayName ?? "someone", created: c?.created ?? null };
}

/** Status of each work item the user can see, by key. Keys they cannot see are simply missing. */
export async function statusesAsUser(keys) {
  const out = new Map();
  for (let i = 0; i < keys.length; i += 50) {
    const chunk = keys.slice(i, i + 50);
    const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: "POST",
      headers: { ...JSON_HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({ jql: `key in (${chunk.join(",")})`, fields: ["status", "summary"], maxResults: 50 }),
    });
    if (!res.ok) continue;
    const body = await res.json();
    for (const issue of body.issues || []) {
      out.set(issue.key, {
        summary: issue.fields?.summary ?? "",
        status: issue.fields?.status?.name ?? "",
        category: issue.fields?.status?.statusCategory?.key ?? "",
      });
    }
  }
  return out;
}

/** True when the user can browse the project. */
export async function canBrowseProject(projectKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}`, { headers: JSON_HEADERS });
  return res.ok;
}
