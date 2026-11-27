#!/usr/bin/env node
/**
 * Claude Code hook: sends an agent receipt to Agent Receipts for Jira.
 *
 * Install (see README for the full steps):
 *   1. Copy this folder (agent-receipt.mjs and summarize.mjs) somewhere on your machine.
 *   2. Set two environment variables from the app's setup page in Jira:
 *        AGENT_RECEIPTS_URL    the web trigger URL
 *        AGENT_RECEIPTS_TOKEN  the ingest token
 *   3. Add to ~/.claude/settings.json (or the repo's .claude/settings.json):
 *        "hooks": { "Stop": [ { "hooks": [ { "type": "command",
 *          "command": "node /path/to/agent-receipt.mjs" } ] } ] }
 *
 * Claude Code runs the hook after every turn and passes JSON on stdin with `session_id`,
 * `transcript_path` and `cwd`. The hook reads the transcript, builds the receipt with
 * summarize.mjs and POSTs it. The app keeps one receipt per session and replaces it on each
 * send, so the receipt in Jira always reflects the whole session so far.
 *
 * The work item comes from the git branch name (feature/PAY-7-refunds -> PAY-7), or from
 * AGENT_RECEIPTS_ISSUE when set. With neither, nothing is sent.
 *
 * This hook never blocks or fails the session: every problem is written to stderr and the
 * process exits 0.
 *
 * Flags for trying it out:
 *   --dry-run       print the receipt instead of sending it
 *   --transcript F  read F instead of stdin (with --root DIR for the repository root)
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { parseJsonl, summarize } from "./summarize.mjs";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};

async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Runs git against the repository without starting the process inside it: on Windows a program
 * named git.exe inside the repository could otherwise be picked up instead of the real one.
 * `-C` points git at the repository; the process itself starts in the system temp folder.
 */
function git(cwd, args) {
  return execFileSync("git", ["-C", cwd, ...args], {
    cwd: tmpdir(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 5000,
    windowsHide: true,
  }).trim();
}

/** The repository root for cwd, or cwd itself when it is not inside a git repository. */
function repoRoot(cwd) {
  try {
    return git(cwd, ["rev-parse", "--show-toplevel"]);
  } catch {
    return cwd;
  }
}

function currentBranch(cwd) {
  try {
    return git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  } catch {
    return null;
  }
}

async function main() {
  const dryRun = args.includes("--dry-run");
  let input = {};
  const transcriptFlag = flag("--transcript");
  if (transcriptFlag) {
    input = { session_id: flag("--session") || "manual-" + Date.now(), transcript_path: transcriptFlag, cwd: flag("--root") || process.cwd() };
  } else {
    const raw = await readStdin();
    input = raw ? JSON.parse(raw) : {};
  }
  const { session_id: sessionId, transcript_path: transcriptPath, cwd } = input;
  if (!sessionId || !transcriptPath || !cwd) {
    console.error("agent-receipt: missing session_id, transcript_path or cwd in hook input; nothing sent.");
    return;
  }

  const root = repoRoot(cwd);
  const entries = parseJsonl(readFileSync(transcriptPath, "utf8"));
  const receipt = summarize(entries, {
    sessionId,
    root,
    issueKey: process.env.AGENT_RECEIPTS_ISSUE || null,
    branch: currentBranch(cwd),
    // The Claude Code version comes from the transcript itself; no second program is started.
  });

  if (dryRun) {
    process.stdout.write(JSON.stringify(receipt, null, 2) + "\n");
    return;
  }
  if (!receipt.issueKey) {
    console.error("agent-receipt: no work item key in the branch name or AGENT_RECEIPTS_ISSUE; nothing sent.");
    return;
  }
  const url = process.env.AGENT_RECEIPTS_URL;
  const token = process.env.AGENT_RECEIPTS_TOKEN;
  if (!url || !token) {
    console.error("agent-receipt: set AGENT_RECEIPTS_URL and AGENT_RECEIPTS_TOKEN (from the app's setup page); nothing sent.");
    return;
  }

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(receipt),
    signal: AbortSignal.timeout(8000),
  });
  const text = await res.text();
  if (!res.ok) console.error(`agent-receipt: the app refused the receipt (${res.status}): ${text.slice(0, 300)}`);
  // When run by hand (--transcript), say what happened; as a hook, stay quiet on success.
  else if (transcriptFlag) console.error(`agent-receipt: stored ${text.slice(0, 200)}`);
}

main().catch((err) => {
  console.error("agent-receipt:", err && err.message ? err.message : err);
});
