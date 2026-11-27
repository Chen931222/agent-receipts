# Agent Receipts for Jira

When an AI coding agent works on a Jira work item, the work item should show what it did: which files it edited, which test commands it ran and whether the last one passed, how many tokens it used, and whether a person has signed off on that exact state.

Agent Receipts does that for Claude Code. A small hook runs after every turn of a session, reads the session's own transcript on the developer's machine, and sends a receipt to the work item named in the git branch (`PAY-7-partial-refunds` goes to PAY-7). The work item panel shows each session's receipt with a one-line verdict. A reviewer can approve a receipt; the approval is a Jira comment by that person, and it is marked out of date if the session keeps going afterwards. A Rovo agent answers "what did the agent do on PAY-7?" and "which PAY work items have unverified agent work?" from the same receipts.

Built with Atlassian Forge for Codegeist 2026.

## What a receipt contains, and what it never contains

| Sent | Never sent |
|---|---|
| Paths of edited files, relative to the repository | File contents, diffs |
| Edits outside the repository: a count only | Their paths |
| Test commands: the runner and subcommand only, such as `npm test` or `npx vitest run`, with pass/fail and counts from the runner's own summary line, or from the exit status when there is none | Arguments, flags, environment variables, URLs, command output |
| Token counts per model | Prompts, replies, the conversation |
| Session id, branch name, Claude Code version, start and last activity time | Account ids or names |

The hook builds the receipt locally ([hook/summarize.mjs](hook/summarize.mjs)); the app checks every field again before storing it ([src/receipt/validate.js](src/receipt/validate.js)).

## How it decides

All judgements are plain code over the stored numbers ([src/receipt/view.js](src/receipt/view.js)). Rovo only phrases what the actions return.

- Tests are judged by the **last** test run in the session: that is the state the work was left in.
- The verdict, in order: last test run failed; no tests were run; last test result unknown (a later step on the same command line, such as a pipe, `||` or `;`, decided the exit status, and no summary line was found); changed after approval; tests passed and approved; tests passed, not yet approved.
- Evidence can only make a result worse: a failing exit status that is visible always counts as failed, and any failure line in the output fails the run even if a later line says passed.
- An approval stores a SHA-256 digest of the receipt the reviewer saw. A later send with different content makes the approval "changed".
- A chained command (`npm ci && npm test`) has one exit status for the whole line. Such runs are marked, because the failure may come from another step.

## Try it without Claude Code

Jira settings → Apps → **Agent Receipts**:

1. Create the ingest token.
2. Under "Try it without Claude Code", enter a work item key and press **Send recorded session**. The app posts a recorded real Claude Code session to its own web trigger, with the same token and the same body shape the hook sends (only the work item key and session id are replaced), and shows the body it sent and the answer. The setup page needs a Jira admin.
3. Open the work item: the receipt is in the **Agent Receipts** panel (add it once from the work item's Apps menu). Press **Approve this receipt**: the approval is a Jira comment in your name.
4. Back on the setup page, press **Send what the agent did next**. It sends the rest of the same session with the same session id, as the hook does after a later turn. The panel now says the receipt changed after approval and asks for a new one.

The recorded session is a real Claude Code (subagent) session that added partial refunds to a small [demo repository](https://github.com/Chen931222/agent-receipts-demo-shop), test-first: the receipt shows the first run with 14 failed and 3 passed, then 17 passed. The agent piped the test output through `tail`, which hides the exit status; the result comes from vitest's own summary line. Later that day a review asked it to refuse refunds on cancelled orders: one more failing test (18 passed, 1 failed), then the fix (19 passed). Both parts are the hook's own output for that session, with only the work item key and session id replaced. By the second part the branch had been merged into main, which has no work item key: the real hook sends nothing then unless `AGENT_RECEIPTS_ISSUE` names the work item.

## Connect Claude Code

1. Copy the [hook](hook) folder to your machine (Node 18+).
2. From the setup page, set `AGENT_RECEIPTS_URL` and `AGENT_RECEIPTS_TOKEN` in your environment.
3. Add the hook to `~/.claude/settings.json`:

```json
{
  "hooks": {
    "Stop": [
      { "hooks": [ { "type": "command", "command": "node /path/to/hook/agent-receipt.mjs" } ] }
    ]
  }
}
```

4. Work on a branch named after the work item. To check what would be sent without sending it:

```
node hook/agent-receipt.mjs --dry-run --transcript <path to a session .jsonl> --root <repository root>
```

The hook never blocks or fails a session; problems are printed to stderr.

## Limits

- Claude Code only. Other agents would need their own hook.
- The receipt is as honest as the transcript: it records what the agent's tool calls did, not whether the code is correct. A person still reviews the change.
- Test detection is by command pattern (npm/pnpm/yarn test, vitest, jest, pytest, go test, cargo test, gradle, mvn, dotnet, rspec, phpunit). A custom script that runs tests under another name is not counted.
- One receipt per session, on the work item it first reported to. If the branch changes to another work item mid-session, later sends are refused (409): start a new session for new work. This keeps an approval from moving to a work item nobody approved.
- The work item comes from the branch name. On a branch without a key (for example `main` after a merge) the hook sends nothing unless `AGENT_RECEIPTS_ISSUE` is set.
- The ingest token is one per site. Anyone holding it can post receipts for any work item on the site, and can tell from the answer whether a work item key exists. Treat it like a password; replacing it on the setup page cuts off old hooks. Per-project tokens are not built.

## Development

```
npm install
npm test
forge register
forge deploy
forge install
```

```
hook/summarize.mjs        transcript -> receipt (no dependencies, runs in the hook)
hook/agent-receipt.mjs    the Claude Code hook
src/ingest.js             web trigger: token, size, validation, work item check
src/receipt/validate.js   field-by-field checks of incoming receipts
src/receipt/view.js       verdict, digest, approval state
src/store.js              Forge SQL: receipts, approvals, ingest log
src/rovo.js               Rovo actions (read-only)
src/frontend/             work item panel, admin setup page
```

## License

Apache-2.0
