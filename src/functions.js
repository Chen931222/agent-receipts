/**
 * Entry points named in manifest.yml.
 */

import { handleIngest } from "./ingest.js";
import { getToken } from "./token.js";
import { projectOfAsApp } from "./jira.js";
import { issueOfSession, logIngest, upsertReceipt } from "./store.js";

/** Web trigger: the Claude Code hook posts receipts here. */
export async function ingest(request) {
  return handleIngest(request, {
    getToken,
    issueOfSession,
    projectOf: projectOfAsApp,
    upsert: upsertReceipt,
    log: logIngest,
    now: () => new Date().toISOString(),
  });
}

export { handler as panelHandler } from "./resolvers/panel.js";
export { handler as setupHandler } from "./resolvers/setup.js";
export { getReceipts, findUnverified } from "./rovo.js";
