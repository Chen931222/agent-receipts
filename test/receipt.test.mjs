import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validateReceipt } from "../src/receipt/validate.js";
import { approvalProblem, approvalState, canonical, digest, summary, testState, verdict } from "../src/receipt/view.js";

const good = () => ({
  v: 1,
  tool: "claude-code",
  toolVersion: "2.1.325",
  sessionId: "0f8e2a4c-1111-2222-3333-444455556666",
  issueKey: "PAY-7",
  branch: "feature/PAY-7-refunds",
  startedAt: "2026-11-26T06:00:00.000Z",
  lastActivityAt: "2026-11-26T06:41:00.000Z",
  models: [{ model: "claude-opus-5-5", input: 10, output: 2000, cacheRead: 90000, cacheWrite: 4000, messages: 12 }],
  files: [{ path: "src/refunds.js", edits: 3 }],
  filesTotal: 1,
  filesOutsideRepo: 0,
  commands: { total: 9, failed: 1 },
  tests: [
    { command: "npm test", passed: false, at: "2026-11-26T06:20:00.000Z" },
    { command: "npm test", passed: true, at: "2026-11-26T06:40:00.000Z" },
  ],
  testsTotal: 2,
});

describe("validateReceipt", () => {
  it("accepts what the hook sends and keeps only known fields", () => {
    const body = { ...good(), prompt: "do the thing", extra: { a: 1 } };
    const r = validateReceipt(body);
    expect(r.ok).toBe(true);
    expect(r.receipt).not.toHaveProperty("prompt");
    expect(r.receipt).not.toHaveProperty("extra");
    expect(r.receipt.tests[1]).toEqual({ command: "npm test", passed: true, counts: null, source: "exit", chained: false, at: "2026-11-26T06:40:00.000Z" });
  });

  it("keeps an unknown result as unknown, with its counts when there are any", () => {
    const b = good();
    b.tests = [
      { command: "npm test (+1 more)", passed: null, source: "unknown", at: null },
      { command: "npm test (+1 more)", passed: false, counts: { passed: 3, failed: 14 }, source: "summary", at: null },
    ];
    const r = validateReceipt(b);
    expect(r.ok).toBe(true);
    expect(r.receipt.tests.map((t) => [t.passed, t.source, t.counts])).toEqual([
      [null, "unknown", null],
      [false, "summary", { passed: 3, failed: 14 }],
    ]);
    b.tests = [{ command: "npm test", passed: "yes", at: null }];
    expect(validateReceipt(b).ok).toBe(false);
  });

  it("refuses absolute paths and paths that climb out of the repository", () => {
    for (const path of ["C:\\Users\\me\\.ssh\\id_rsa", "/etc/passwd", "../secrets.env", "src/../../x"]) {
      const b = good();
      b.files = [{ path, edits: 1 }];
      expect(validateReceipt(b).ok, path).toBe(false);
    }
  });

  it("refuses bad keys, ids and oversized lists", () => {
    const cases = [
      (b) => (b.issueKey = "pay-7"),
      (b) => (b.issueKey = "PAY-0"),
      (b) => (b.sessionId = "short"),
      (b) => (b.sessionId = "../../etc/passwd-0000"),
      (b) => (b.tests = Array.from({ length: 51 }, () => ({ command: "npm test", passed: true, at: null }))),
      (b) => (b.tests = [{ command: "x".repeat(161), passed: true, at: null }]),
      (b) => (b.startedAt = "yesterday"),
      (b) => (b.v = 2),
    ];
    for (const change of cases) {
      const b = good();
      change(b);
      expect(validateReceipt(b).ok, change.toString()).toBe(false);
    }
    expect(validateReceipt(null).ok).toBe(false);
    expect(validateReceipt([]).ok).toBe(false);
  });

  it("turns negative or fractional counts into zero instead of storing them", () => {
    const b = good();
    b.models[0].input = -5;
    b.models[0].output = 1.5;
    b.commands = { total: "9", failed: -1 };
    const r = validateReceipt(b);
    expect(r.ok).toBe(true);
    expect(r.receipt.models[0].input).toBe(0);
    expect(r.receipt.models[0].output).toBe(0);
    expect(r.receipt.commands).toEqual({ total: 0, failed: 0 });
  });

  it("never throws, whatever JSON arrives", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (v) => {
        const r = validateReceipt(v);
        expect(typeof r.ok).toBe("boolean");
      }),
    );
  });
});

describe("view", () => {
  it("judges tests by the last run", () => {
    expect(testState(good()).state).toBe("passing");
    const b = good();
    b.tests.reverse();
    expect(testState(b)).toMatchObject({ state: "failing", runs: 2, failedRuns: 1 });
    b.tests = [];
    expect(testState(b).state).toBe("none");
  });

  it("gives the same digest whatever the key order, and a different one when content changes", () => {
    const a = validateReceipt(good()).receipt;
    const reverseKeys = (v) =>
      Array.isArray(v) ? v.map(reverseKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).reverse().map((k) => [k, reverseKeys(v[k])])) : v;
    const reordered = reverseKeys(a);
    expect(Object.keys(reordered)[0]).not.toBe(Object.keys(a)[0]);
    expect(digest(reordered)).toBe(digest(a));
    const changed = { ...a, tests: [...a.tests, { command: "npm test", passed: false, chained: false, at: null }] };
    expect(digest(changed)).not.toBe(digest(a));
    expect(canonical({ b: 1, a: [2, { d: 3, c: null }] })).toBe('{"a":[2,{"c":null,"d":3}],"b":1}');
  });

  it("refuses an approval for a receipt the reviewer did not see, or on another work item", () => {
    const row = { id: 1, issueKey: "PAY-7", digest: "abc" };
    expect(approvalProblem(row, "PAY-7", "abc")).toBe(null);
    expect(approvalProblem(row, "PAY-7", "old")).toMatch(/changed while you were looking/);
    expect(approvalProblem(row, "PAY-7", undefined)).toMatch(/changed while you were looking/);
    expect(approvalProblem(row, "PAY-8", "abc")).toMatch(/not on this work item/);
    expect(approvalProblem(null, "PAY-7", "abc")).toMatch(/not on this work item/);
  });

  it("marks an approval out of date when the receipt changed after it", () => {
    expect(approvalState("abc", null)).toBe("unapproved");
    expect(approvalState("abc", { digest: "abc" })).toBe("approved");
    expect(approvalState("abc", { digest: "old" })).toBe("changed");
  });

  it("puts a failing last run ahead of everything in the verdict", () => {
    const receipt = validateReceipt(good()).receipt;
    const row = { id: 3, receipt, digest: digest(receipt), updates: 4, receivedAt: "2026-11-26T06:41:05.000Z" };
    expect(verdict(summary(row, null)).text).toBe("Tests passed, not yet approved");
    expect(verdict(summary(row, { digest: row.digest })).text).toBe("Tests passed, approved");
    expect(verdict(summary(row, { digest: "old" })).text).toBe("Changed after approval");
    receipt.tests.push({ command: "npm test", passed: false, chained: false, at: null });
    expect(verdict(summary(row, { digest: row.digest })).text).toBe("Last test run failed");
    receipt.tests = [{ command: "npm test (+1 more)", passed: null, source: "unknown", chained: true, at: null }];
    expect(verdict(summary(row, { digest: row.digest })).text).toBe("Last test result unknown");
    receipt.tests = [];
    expect(verdict(summary(row, null)).text).toBe("No tests were run");
    expect(summary(row, null)).toMatchObject({ label: "AR-3", minutes: 41, tokens: { output: 2000 } });
  });
});
