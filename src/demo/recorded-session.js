/**
 * A real Claude Code session, recorded for the setup page's "Send recorded session" button.
 *
 * On 2026-11-26 a Claude Code subagent (version 2.1.330) added partial refunds to a small demo
 * repository on branch PAY-7-partial-refunds, test-first. This is the receipt the hook built from that
 * session's transcript with `node hook/agent-receipt.mjs --dry-run`, unchanged. The demo repository
 * (agent-receipts-demo-shop, commit "PAY-7: partial refunds") is kept alongside this app.
 *
 * The first test run shows 14 failed and 3 passed: the new tests before the implementation. The
 * agent piped the output (npm test 2>&1 | tail), which hides the exit status; the result comes from
 * vitest's own summary line.
 *
 * On replay, the session id and the work item key are replaced, nothing else.
 */
export default {
  "v": 1,
  "tool": "claude-code",
  "toolVersion": "2.1.330",
  "sessionId": "agent-a02852a3610c9316c",
  "issueKey": "PAY-7",
  "branch": "PAY-7-partial-refunds",
  "startedAt": "2026-11-26T08:42:29.429Z",
  "lastActivityAt": "2026-11-26T08:42:53.844Z",
  "models": [
    {
      "model": "claude-opus-5-5",
      "input": 8,
      "output": 2186,
      "cacheRead": 203344,
      "cacheWrite": 71480,
      "messages": 4
    }
  ],
  "files": [
    {
      "path": "src/refunds.js",
      "edits": 1
    },
    {
      "path": "test/refunds.test.js",
      "edits": 1
    }
  ],
  "filesTotal": 2,
  "filesOutsideRepo": 0,
  "commands": {
    "total": 3,
    "failed": 0
  },
  "tests": [
    {
      "command": "npm test (+1 more)",
      "passed": false,
      "counts": {
        "passed": 3,
        "failed": 14
      },
      "source": "summary",
      "chained": true,
      "at": "2026-11-26T08:42:43.461Z"
    },
    {
      "command": "npm test (+1 more)",
      "passed": true,
      "counts": {
        "passed": 17,
        "failed": 0
      },
      "source": "summary",
      "chained": true,
      "at": "2026-11-26T08:42:50.255Z"
    }
  ],
  "testsTotal": 2
};
