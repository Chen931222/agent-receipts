import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  cleanCommand,
  isTestCommand,
  issueKeyFromBranch,
  parseJsonl,
  relativePath,
  exitHidden,
  parseTestCounts,
  summarize,
  testSegment,
} from "../hook/summarize.mjs";

const ROOT = "C:\\work\\shop";

// Small builders for transcript lines in the shape Claude Code writes them.
let n = 0;
const ts = () => new Date(Date.UTC(2026, 10, 26, 6, 0, n++)).toISOString();
const assistant = (id, model, usage, content = []) => ({
  type: "assistant",
  timestamp: ts(),
  gitBranch: "feature/PAY-7-refunds",
  version: "2.1.283",
  message: { id, model, usage, content },
});
const toolUse = (id, name, input) => ({ type: "tool_use", id, name, input });
const result = (toolUseId, isError) => ({
  type: "user",
  timestamp: ts(),
  message: { content: [{ type: "tool_result", tool_use_id: toolUseId, is_error: isError }] },
});
const usage = (i, o, cr = 0, cw = 0) => ({
  input_tokens: i,
  output_tokens: o,
  cache_read_input_tokens: cr,
  cache_creation_input_tokens: cw,
});

describe("summarize", () => {
  it("counts each assistant message once even when it spans several lines", () => {
    const u = usage(10, 200, 1000, 50);
    const entries = [
      assistant("msg_1", "claude-opus-5-5", u, [{ type: "text", text: "a" }]),
      assistant("msg_1", "claude-opus-5-5", u, [toolUse("t1", "Bash", { command: "npm test" })]),
      result("t1", false),
    ];
    const r = summarize(entries, { sessionId: "s-1", root: ROOT });
    expect(r.models).toEqual([
      { model: "claude-opus-5-5", input: 10, output: 200, cacheRead: 1000, cacheWrite: 50, messages: 1 },
    ]);
  });

  it("records test runs with pass/fail from the Bash exit status, in order", () => {
    const entries = [
      assistant("m1", "claude-opus-5-5", usage(1, 1), [toolUse("a", "Bash", { command: "npm test" })]),
      result("a", true),
      assistant("m2", "claude-opus-5-5", usage(1, 1), [toolUse("b", "Bash", { command: "git status" })]),
      result("b", false),
      assistant("m3", "claude-opus-5-5", usage(1, 1), [toolUse("c", "Bash", { command: "npm test -- refunds" })]),
      result("c", false),
    ];
    const r = summarize(entries, { sessionId: "s-1", root: ROOT });
    expect(r.tests.map((t) => [t.command, t.passed])).toEqual([
      ["npm test", false],
      ["npm test (+2 more)", true],
    ]);
    expect(r.commands).toEqual({ total: 3, failed: 1 });
  });

  it("ignores tool calls that never got a result (refused or interrupted)", () => {
    const entries = [
      assistant("m1", "claude-opus-5-5", usage(1, 1), [
        toolUse("a", "Bash", { command: "npm test" }),
        toolUse("b", "Edit", { file_path: "C:\\work\\shop\\src\\pay.js" }),
      ]),
    ];
    const r = summarize(entries, { sessionId: "s-1", root: ROOT });
    expect(r.tests).toEqual([]);
    expect(r.files).toEqual([]);
  });

  it("names edited files relative to the repo and only counts files outside it", () => {
    const entries = [
      assistant("m1", "claude-opus-5-5", usage(1, 1), [
        toolUse("a", "Edit", { file_path: "C:\\work\\shop\\src\\pay.js" }),
        toolUse("b", "Write", { file_path: "c:/work/shop/src/pay.js" }),
        toolUse("c", "Write", { file_path: "C:\\Users\\me\\.ssh\\config" }),
        toolUse("d", "Edit", { file_path: "C:\\work\\shop\\README.md" }),
      ]),
      result("a", false),
      result("b", false),
      result("c", false),
      result("d", true), // failed edit: nothing changed
    ];
    const r = summarize(entries, { sessionId: "s-1", root: ROOT });
    expect(r.files).toEqual([{ path: "src/pay.js", edits: 2 }]);
    expect(r.filesOutsideRepo).toBe(1);
    expect(JSON.stringify(r)).not.toContain(".ssh");
  });

  it("takes the work item key from the branch, unless one is given", () => {
    const entries = [assistant("m1", "claude-opus-5-5", usage(1, 1))];
    expect(summarize(entries, { sessionId: "s", root: ROOT }).issueKey).toBe("PAY-7");
    expect(summarize(entries, { sessionId: "s", root: ROOT, issueKey: "OPS-2" }).issueKey).toBe("OPS-2");
  });

  it("skips subagent (sidechain) lines mixed into a main transcript, and synthetic messages", () => {
    const main = assistant("m7", "claude-opus-5-5", usage(1, 1));
    const side = assistant("m9", "claude-opus-5-5", usage(999, 999));
    side.isSidechain = true;
    const synthetic = assistant("m8", "<synthetic>", usage(5, 5));
    const r = summarize([main, side, synthetic], { sessionId: "s", root: ROOT });
    expect(r.models).toEqual([{ model: "claude-opus-5-5", input: 1, output: 1, cacheRead: 0, cacheWrite: 0, messages: 1 }]);
  });

  it("counts a subagent's own transcript, where every line is a sidechain line", () => {
    const side = assistant("m9", "claude-opus-5-5", usage(3, 4), [toolUse("t", "Bash", { command: "npm test" })]);
    side.isSidechain = true;
    const res = result("t", false);
    res.isSidechain = true;
    const r = summarize([side, res], { sessionId: "s", root: ROOT });
    expect(r.models[0].output).toBe(4);
    expect(r.tests).toHaveLength(1);
  });

  it("never carries prompt text or command output", () => {
    const entries = [
      { type: "user", timestamp: ts(), message: { content: "my password is hunter2" } },
      assistant("m1", "claude-opus-5-5", usage(1, 1), [
        { type: "text", text: "secret plan" },
        toolUse("a", "Bash", { command: "npm test" }),
      ]),
      {
        type: "user",
        timestamp: ts(),
        message: { content: [{ type: "tool_result", tool_use_id: "a", is_error: false, content: "TOKEN=xyz" }] },
        toolUseResult: { stdout: "TOKEN=xyz" },
      },
    ];
    const s = JSON.stringify(summarize(entries, { sessionId: "s", root: ROOT }));
    for (const bad of ["hunter2", "secret plan", "xyz"]) expect(s).not.toContain(bad);
  });
});

describe("test results hidden by pipes", () => {
  const withOutput = (toolUseId, isError, text) => ({
    type: "user",
    timestamp: ts(),
    message: { content: [{ type: "tool_result", tool_use_id: toolUseId, is_error: isError, content: text }] },
  });

  it("reads the runner's summary when a pipe hides the exit status", () => {
    const cmd = "cd shop && npm test 2>&1 | tail -40";
    const entries = [
      assistant("m1", "claude-opus-5-5", usage(1, 1), [toolUse("a", "Bash", { command: cmd })]),
      withOutput("a", false, " Test Files  1 failed (1)\n      Tests  14 failed | 3 passed (17)\n"),
      assistant("m2", "claude-opus-5-5", usage(1, 1), [toolUse("b", "Bash", { command: cmd })]),
      withOutput("b", false, "      Tests  17 passed (17)\n"),
    ];
    const r = summarize(entries, { sessionId: "s", root: ROOT });
    expect(r.tests.map((t) => [t.passed, t.counts, t.source])).toEqual([
      [false, { passed: 3, failed: 14 }, "summary"],
      [true, { passed: 17, failed: 0 }, "summary"],
    ]);
    expect(JSON.stringify(r)).not.toContain("Test Files");
  });

  it("says unknown, not passed, when a pipe hides the exit status and there is no summary", () => {
    const entries = [
      assistant("m1", "claude-opus-5-5", usage(1, 1), [toolUse("a", "Bash", { command: "npm test | head -5" })]),
      withOutput("a", false, "> demo@1.0.0 test\n> vitest run\n"),
    ];
    const r = summarize(entries, { sessionId: "s", root: ROOT });
    expect(r.tests[0]).toMatchObject({ passed: null, source: "unknown" });
  });

  it("trusts the exit status when nothing pipes it", () => {
    const entries = [
      assistant("m1", "claude-opus-5-5", usage(1, 1), [toolUse("a", "Bash", { command: "npm test" })]),
      withOutput("a", true, "some crash"),
    ];
    expect(summarize(entries, { sessionId: "s", root: ROOT }).tests[0]).toMatchObject({ passed: false, source: "exit" });
  });

  it("never lets printed text turn a failure into a pass", () => {
    const entries = [
      // exit status 1 visible, but the output contains a passing summary line
      assistant("m1", "claude-opus-5-5", usage(1, 1), [toolUse("a", "Bash", { command: "npm test" })]),
      withOutput("a", true, "      Tests  17 passed (17)\nError: coverage threshold"),
      // exit 0, but the last summary says failures
      assistant("m2", "claude-opus-5-5", usage(1, 1), [toolUse("b", "Bash", { command: "npm test" })]),
      withOutput("b", false, "Tests  17 passed (17)\n...\n      Tests  2 failed | 15 passed (17)\n"),
      // piped: an earlier fake pass line, the real summary last
      assistant("m3", "claude-opus-5-5", usage(1, 1), [toolUse("c", "Bash", { command: "npm test | tail" })]),
      withOutput("c", false, "console.log: Tests  99 passed (99)\n      Tests  1 failed | 16 passed (17)\n"),
    ];
    const r = summarize(entries, { sessionId: "s", root: ROOT });
    expect(r.tests.map((t) => [t.passed, t.source])).toEqual([
      [false, "exit"],
      [false, "summary"],
      [false, "summary"],
    ]);
  });

  it("counts a run as failed when any summary-shaped line reports failures", () => {
    // a test prints a fake clean summary after the real failing one
    expect(parseTestCounts("      Tests  2 failed | 15 passed (17)\nconsole: Tests  17 passed (17)").failed).toBeGreaterThan(0);
    // mocha: a "failing" line not directly after "passing"
    expect(parseTestCounts("  3 failing\n...\n  15 passing (20ms)").failed).toBeGreaterThan(0);
    // two runs in one command, the first failed
    expect(parseTestCounts("Tests:       1 failed, 9 passed, 10 total\nTests:       10 passed, 10 total").failed).toBeGreaterThan(0);
    // clean output stays clean
    expect(parseTestCounts("      Tests  17 passed (17)")).toEqual({ passed: 17, failed: 0 });
  });

  it("parses the summary lines of common runners", () => {
    expect(parseTestCounts("Tests:       2 failed, 15 passed, 17 total")).toEqual({ passed: 15, failed: 2 });
    expect(parseTestCounts("========= 2 failed, 15 passed in 0.12s =========")).toEqual({ passed: 15, failed: 2 });
    expect(parseTestCounts("============ 15 passed in 1.02s ============")).toEqual({ passed: 15, failed: 0 });
    expect(parseTestCounts("test result: FAILED. 3 passed; 2 failed; 0 ignored")).toEqual({ passed: 3, failed: 2 });
    expect(parseTestCounts("  15 passing (20ms)\n  2 failing")).toEqual({ passed: 15, failed: 2 });
    expect(parseTestCounts("ok  \texample.com/a\t0.1s\nFAIL\texample.com/b\t0.2s")).toEqual({ passed: 1, failed: 1 });
    expect(parseTestCounts("\u001b[32m Tests \u001b[39m 3 passed (3)")).toEqual({ passed: 3, failed: 0 });
    expect(parseTestCounts("nothing here")).toBe(null);
  });

  it("knows when a later step decides the exit status", () => {
    expect(exitHidden("npm test 2>&1 | tail", "npm test")).toBe(true);
    expect(exitHidden("npm test || true", "npm test")).toBe(true);
    expect(exitHidden("npm test || echo fail", "npm test")).toBe(true);
    expect(exitHidden("npm test; echo done", "npm test")).toBe(true);
    expect(exitHidden("npm test\necho done", "npm test")).toBe(true);
    expect(exitHidden("npm test && git status || true", "npm test")).toBe(true);
    expect(exitHidden("npm test && git status", "npm test")).toBe(false);
    expect(exitHidden("npm test > out.txt 2>&1", "npm test")).toBe(false);
    expect(exitHidden("cd app && npm test", "npm test")).toBe(false);
    expect(exitHidden("npm test", "npm test")).toBe(false);
  });
});

describe("helpers", () => {
  it("recognises common test runners and not other commands", () => {
    for (const c of ["npm test", "pnpm run test", "npx vitest run", "pytest -q", "python -m pytest", "go test ./...", "cargo test", "./gradlew test", "dotnet test"]) {
      expect(isTestCommand(c), c).toBe(true);
    }
    for (const c of ["npm install", "git commit -m test", "cat test.txt", "ls tests"]) {
      expect(isTestCommand(c), c).toBe(false);
    }
  });

  it("keeps only the test step of a chained command, and ignores heredoc text", () => {
    expect(testSegment('cd app && npx vitest run 2>&1 && git commit -m "x" --author a@b.c')).toBe("npx vitest run 2>&1");
    expect(testSegment("python - <<'EOF'\nprint('pytest')\nEOF")).toBe(null);
    expect(testSegment("npm ci && npm test")).toBe("npm test");
  });

  it("marks chained test runs, whose exit status may come from another step", () => {
    const entries = [
      assistant("m1", "claude-opus-5-5", usage(1, 1), [
        toolUse("a", "Bash", { command: "npm test" }),
        toolUse("b", "Bash", { command: "npm ci && npm test" }),
      ]),
      result("a", false),
      result("b", true),
    ];
    const r = summarize(entries, { sessionId: "s", root: ROOT });
    expect(r.tests.map((t) => [t.command, t.chained])).toEqual([
      ["npm test", false],
      ["npm test", true],
    ]);
  });

  it("keeps only the runner and subcommand, never arguments", () => {
    expect(cleanCommand("npm test")).toBe("npm test");
    expect(cleanCommand("npx vitest run 2>&1")).toBe("npx vitest run (+1 more)");
    expect(cleanCommand("python -m pytest -q tests/test_pay.py")).toBe("python -m pytest (+2 more)");
    expect(cleanCommand("./gradlew test")).toBe("gradlew test");
    expect(cleanCommand("API_KEY=abc123 db_pass=x npm test")).toBe("npm test");
    expect(cleanCommand("C:\\tools\\secret-abc\\pytest.exe -k x")).toBe("pytest.exe (+2 more)");
    expect(cleanCommand("go test ./... -run TestKey")).toBe("go test (+3 more)");
  });

  it("never lets a secret through, whatever shape it has", () => {
    const secret = "S3cr3tValue";
    const shapes = [
      `npm test -- --token ${secret}`,
      `npm test -- --token=${secret}`,
      `pytest --base-url https://me:${secret}@host/x`,
      `npx jest -H "Authorization: Bearer ${secret}"`,
      `npx jest -H "X-Api-Key: ${secret}"`,
      `TOKEN=${secret} npm test`,
      `token=${secret} npm test`,
      `mvn test -Dpassword=${secret}`,
      `npm test -- -p ${secret}`,
      `npm test ${secret}`,
    ];
    for (const s of shapes) expect(cleanCommand(s), s).not.toContain(secret);
    fc.assert(
      fc.property(fc.array(fc.stringMatching(/^[A-Za-z0-9=:@/._-]{1,12}$/), { maxLength: 6 }), (args) => {
        const out = cleanCommand(["npm", "test", ...args, secret].join(" "));
        expect(out).not.toContain(secret);
      }),
    );
  });

  it("finds work item keys in branch names", () => {
    expect(issueKeyFromBranch("feature/PAY-7-refunds")).toBe("PAY-7");
    expect(issueKeyFromBranch("PAY-12")).toBe("PAY-12");
    expect(issueKeyFromBranch("main")).toBe(null);
    expect(issueKeyFromBranch("utf-8-fix")).toBe(null);
  });

  it("refuses paths outside the root, including look-alike prefixes", () => {
    expect(relativePath("C:\\work\\shop2\\a.js", ROOT)).toBe(null);
    expect(relativePath("C:\\work\\shop\\a.js", ROOT)).toBe("a.js");
    expect(relativePath("/home/u/shop/src/a.js", "/home/u/shop")).toBe("src/a.js");
    expect(relativePath("C:\\work\\shop\\..\\secrets.env", ROOT)).toBe(null);
    expect(relativePath("C:\\work\\shop\\src\\..\\..\\shop2\\a.js", ROOT)).toBe(null);
    expect(relativePath("C:\\work\\shop\\src\\.\\a.js", ROOT)).toBe("src/a.js");
    expect(relativePath("src/a.js", ROOT)).toBe(null);
  });

  it("parses JSONL and drops half-written lines", () => {
    expect(parseJsonl('{"a":1}\n{"b":\n\n{"c":3}\n')).toEqual([{ a: 1 }, { c: 3 }]);
  });

  it("never names a file outside the root, whatever the path", () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom("a", "b", "..", "shop", "work", "C:", "x.js")), (parts) => {
        const p = parts.join("/");
        const rel = relativePath(p, "C:/work/shop");
        if (rel !== null) expect(p.toLowerCase().startsWith("c:/work/shop/")).toBe(true);
      }),
    );
  });
});
