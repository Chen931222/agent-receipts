/**
 * A real Claude Code session, recorded for the setup page's "Send recorded session" button.
 *
 * On 2026-11-26 a Claude Code subagent (version 2.1.330) added partial refunds to a small demo
 * repository on branch PAY-7-partial-refunds, test-first. This is the receipt the hook built from that
 * session's transcript with `node hook/agent-receipt.mjs --dry-run`, unchanged. The demo repository
 * is github.com/Chen931222/agent-receipts-demo-shop (commit "PAY-7: partial refunds").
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

/**
 * The same session later that day. A review asked the agent to refuse refunds on cancelled
 * orders (commit "PAY-7 review: refuse refunds on cancelled orders" in the demo repository). It
 * wrote a failing test (18 passed, 1 failed), then the fix (19 passed). This is the hook's
 * --dry-run output for the whole session at that point. The branch had been merged by then, so the
 * transcript's last branch is main and the hook found no work item key in it (issueKey null): the
 * real hook sends nothing in that case unless AGENT_RECEIPTS_ISSUE is set, which is how this part was
 * sent from the developer's machine on 2026-11-27. Here the key is filled in as PAY-7; nothing else
 * is changed.
 *
 * "Send what the agent did next" sends this with the same session id as the first replay, so the
 * stored receipt is replaced, as it is when the real hook sends again after a later turn. If the
 * first part was approved, the panel then shows that the receipt changed after approval.
 */
export const followUp = {
  "v": 1,
  "tool": "claude-code",
  "toolVersion": "2.1.330",
  "sessionId": "agent-a02852a3610c9316c",
  "issueKey": "PAY-7",
  "branch": "main",
  "startedAt": "2026-11-26T08:42:29.429Z",
  "lastActivityAt": "2026-11-26T16:17:11.621Z",
  "models": [
    {
      "model": "claude-opus-5-5",
      "input": 14,
      "output": 3313,
      "cacheRead": 348115,
      "cacheWrite": 144926,
      "messages": 7
    }
  ],
  "files": [
    {
      "path": "src/refunds.js",
      "edits": 3
    },
    {
      "path": "test/refunds.test.js",
      "edits": 2
    }
  ],
  "filesTotal": 2,
  "filesOutsideRepo": 0,
  "commands": {
    "total": 5,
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
    },
    {
      "command": "npm test (+1 more)",
      "passed": false,
      "counts": {
        "passed": 18,
        "failed": 1
      },
      "source": "summary",
      "chained": true,
      "at": "2026-11-26T16:17:01.420Z"
    },
    {
      "command": "npm test (+1 more)",
      "passed": true,
      "counts": {
        "passed": 19,
        "failed": 0
      },
      "source": "summary",
      "chained": true,
      "at": "2026-11-26T16:17:08.501Z"
    }
  ],
  "testsTotal": 4
};
