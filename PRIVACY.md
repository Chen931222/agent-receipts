# Privacy

Agent Receipts for Jira stores, in the app's Forge storage on the Atlassian site where it is installed:

- **Receipts**: for each Claude Code session, the session id, the Jira work item key and project key, the branch name, the Claude Code version, start and last activity times, token counts per model, paths of edited files relative to the repository, the number of edits outside the repository, the number of commands run and failed, and for each test run the runner and subcommand (such as `npm test`), whether it passed, and when.
- **Approvals**: the receipt, the id of the Jira comment that records the approval, a digest of the receipt at approval time, and the time.
- **Ingest log**: the last 50 sends to the web trigger, with time, result, work item key and session id.
- **Ingest token**: a random secret, in Forge encrypted secret storage.

It does not store prompts, replies, command arguments or output, file contents, or account ids. Who approved a receipt is the author of the Jira comment, which Jira keeps under its own rules; the app reads the author's display name from Jira when showing the approval.

The hook runs on the developer's machine and sends only the fields above to the app's web trigger on the same Atlassian site. Nothing is sent anywhere else.

Data stays in Forge storage until the app is uninstalled. The app is offered for evaluation as part of Codegeist 2026 and has no other data processing.

Logs: the app's functions may write error messages to Forge logs, which do not include receipt contents.

Contact: open an issue on the app's repository.
