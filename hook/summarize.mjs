/**
 * Builds an agent receipt from a Claude Code session transcript.
 *
 * Claude Code writes every session to a JSONL file (one JSON object per line). This module reads
 * those objects and keeps only what a reviewer needs to judge the work, never the conversation:
 *
 *   - which files the agent edited (paths relative to the repository; files outside it are only counted)
 *   - which test commands it ran and whether each one passed (Bash exit status)
 *   - how many tokens the session used, per model
 *   - when the session started and last did something
 *
 * No prompt text, no command output and no file contents leave the machine. Test commands are
 * shortened and anything that looks like `NAME=value` is masked before it is sent.
 *
 * This file has no dependencies so the hook can be copied anywhere Node 18+ runs.
 */

export const RECEIPT_VERSION = 1;

// Commands that count as "running the tests". Matched against each Bash command the agent ran.
export const TEST_PATTERNS = [
  /\b(npm|pnpm|yarn|bun)\s+(run\s+)?test\b/,
  /\bnpx\s+(vitest|jest|playwright\s+test|mocha)\b/,
  /\b(vitest|jest|mocha|ava)\b(\s|$)/,
  /\bpytest\b|\bpython[0-9.]*\s+-m\s+(pytest|unittest)\b/,
  /\bgo\s+test\b/,
  /\bcargo\s+(test|nextest)\b/,
  /\b(mvn|mvnw|\.\/mvnw)\b.*\b(test|verify)\b/,
  /\b(gradle|gradlew|\.\/gradlew)\b.*\btest\b/,
  /\bdotnet\s+test\b/,
  /\b(rspec|phpunit)\b|\bbundle\s+exec\s+rspec\b/,
];

// Tools that change files, and the input field that holds the path.
const EDIT_TOOLS = { Edit: "file_path", MultiEdit: "file_path", Write: "file_path", NotebookEdit: "notebook_path" };

const MAX_FILES = 200;
const MAX_TESTS = 50;
const MAX_COMMAND = 160;

/**
 * Returns the part of a shell command that runs the tests, or null when it does not run any.
 * Agents often chain commands (`cd app && npx vitest run && git commit ...`); the receipt shows
 * only the test step, so paths, commit messages and e-mail addresses in the rest stay local.
 * Heredoc bodies are dropped first: a script that merely mentions "pytest" is not a test run.
 */
export function testSegment(command) {
  if (typeof command !== "string") return null;
  const withoutHeredocs = command.replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n\1\b/g, "");
  for (const part of withoutHeredocs.split(/&&|\|\||[;\n|]/)) {
    const seg = part.trim();
    if (seg && TEST_PATTERNS.some((re) => re.test(seg))) return seg;
  }
  return null;
}

/**
 * Reads a test runner's own summary line from its output and returns { passed, failed } counts,
 * or null when no known summary line is there. Only the two numbers leave this function.
 *
 * This matters because agents often pipe test output (`npm test 2>&1 | tail -20`): the shell then
 * reports the exit status of `tail`, which is 0 even when tests failed.
 */
export function parseTestCounts(text) {
  if (typeof text !== "string" || !text) return null;
  const all = text.replace(/\u001b\[[0-9;]*m/g, ""); // strip terminal colours
  // Go prints one line per package; count them over the whole output.
  const goOk = (all.match(/^ok\s+\S+/gm) || []).length;
  const goFail = (all.match(/^FAIL\s+\S+/gm) || []).length;
  // Every other runner prints its summary at the end. Use the LAST summary line, so text a test
  // printed earlier (or an earlier run in the same command) cannot stand in for the real result.
  const lines = all.split(/\r?\n/);
  const SUMMARY = /^\s*Tests\s+[^\n(]*\(\d+\)\s*$|^Tests:\s+.*total|test result: \w+\. \d+ passed|^=+ .* in [\d.]+s|^\s*\d+ passing\b/;
  let idx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (SUMMARY.test(lines[i])) {
      idx = i;
      break;
    }
  }
  if (idx < 0) return goOk + goFail > 0 ? { passed: goOk, failed: goFail } : null;
  const counts = lastSummaryCounts(lines, idx);
  if (!counts) return null;
  // Evidence can only make the result worse: if ANY summary-shaped line in the output reports
  // failures (an earlier run in the same command, mocha's "N failing" on any line, a Go FAIL
  // line), the run counts as failed even when the last summary looks clean. A test that prints a
  // fake passing line therefore cannot hide a real failure; a fake failing line only errs safe.
  const FAILURE_LINE = /^\s*Tests\s+\d+ failed|^Tests:\s+\d+ failed|test result: FAILED|^=+ .*\d+ (failed|error)|^\s*[1-9]\d* failing\b|^FAIL\s+\S+/;
  if (counts.failed === 0 && lines.some((l) => FAILURE_LINE.test(l))) return { passed: counts.passed, failed: Math.max(1, goFail) };
  return counts;
}

/** Counts from the summary line at `idx` and the two lines after it (mocha prints "failing" next). */
function lastSummaryCounts(lines, idx) {
  // The summary line and its neighbours (mocha prints "failing" on the line after "passing").
  const t = lines.slice(idx, idx + 3).join("\n");
  const n = (re) => {
    const m = t.match(re);
    return m ? Number(m[1]) : 0;
  };
  let m;
  // vitest:  "Tests  14 failed | 3 passed (17)"   "Tests  17 passed (17)"
  if ((m = t.match(/^\s*Tests\s+([^\n(]*)\(\d+\)\s*$/m)) && /passed|failed/.test(m[1])) {
    return { passed: n(/^\s*Tests\s+(?:[^\n]*?\|\s*)?(\d+) passed/m), failed: n(/^\s*Tests\s+(\d+) failed/m) };
  }
  // jest:  "Tests:       2 failed, 15 passed, 17 total"
  if ((m = t.match(/^Tests:\s+([^\n]*)total/m))) {
    return { passed: Number((m[1].match(/(\d+) passed/) || [0, 0])[1]), failed: Number((m[1].match(/(\d+) failed/) || [0, 0])[1]) };
  }
  // cargo:  "test result: FAILED. 3 passed; 2 failed; ..."
  if ((m = t.match(/test result: \w+\. (\d+) passed; (\d+) failed/))) return { passed: Number(m[1]), failed: Number(m[2]) };
  // pytest:  "===== 2 failed, 15 passed in 0.12s ====="   "15 passed in 1.02s"
  if ((m = t.match(/^=+ (.*?) in [\d.]+s(?: \([^)]*\))? =+\s*$/m)) && /passed|failed|error/.test(m[1])) {
    const pick = (w) => Number((m[1].match(new RegExp(`(\\d+) ${w}`)) || [0, 0])[1]);
    return { passed: pick("passed"), failed: pick("failed") + pick("error") };
  }
  // mocha:  "15 passing"  "2 failing"
  if (/^\s*\d+ passing\b/m.test(t)) return { passed: n(/^\s*(\d+) passing\b/m), failed: n(/^\s*(\d+) failing\b/m) };
  return null;
}

/**
 * True when something after the test step decides the command line's exit status, so a failing
 * test run can still end in success: a pipe (`npm test | tail`), `||` (`npm test || true`), `;` or a
 * new line (`npm test; echo done`). Only `&&` keeps a failure visible, because the line stops at the
 * failing step. Redirections (`2>&1`, `> out.txt`) do not change the exit status.
 */
export function exitHidden(command, segment) {
  const i = command.indexOf(segment);
  if (i < 0) return false;
  const rest = command
    .slice(i + segment.length)
    .replace(/^(\s*(\d?>&\d|\d?>>?\s*[^\s|;&]+))*/, "")
    .trim();
  if (!rest) return false;
  if (!rest.startsWith("&&")) return true;
  return /\|\||;|\n|\|/.test(rest.replace(/&&/g, ""));
}

/** True when a shell command runs tests somewhere in it. */
export function isTestCommand(command) {
  return testSegment(command) !== null;
}

// Words a test command may keep after the program name. Everything else (arguments, flags,
// values, paths, URLs, headers) is dropped and only counted.
const SAFE_WORDS = new Set([
  "test", "run", "exec", "x", "nextest", "verify",
  "vitest", "jest", "mocha", "ava", "playwright", "pytest", "unittest", "rspec", "phpunit",
  "-m",
]);

/**
 * Reduces a test command to the runner and its subcommand, for example `npm test` or
 * `npx vitest run`, plus how many other words followed. Arguments are never sent: a reviewer needs
 * to know which suite ran, and arguments are where tokens, passwords and URLs with credentials
 * end up. An allow-list cannot leak a secret shape nobody thought of; a mask list can.
 */
export function cleanCommand(command) {
  const words = String(command).trim().split(/\s+/).filter(Boolean);
  // Leading environment assignments (FOO=bar npm test) are dropped entirely.
  while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift();
  if (words.length === 0) return "(command)";
  // The program: its file name only, and only if it is a plain name (npm, ./gradlew -> gradlew).
  const program = words[0].replace(/^.*[\\/]/, "");
  const kept = [/^[A-Za-z0-9._-]{1,40}$/.test(program) ? program : "(program)"];
  let i = 1;
  while (i < words.length && kept.length < 4 && SAFE_WORDS.has(words[i])) kept.push(words[i++]);
  const rest = words.length - i;
  const out = kept.join(" ") + (rest > 0 ? ` (+${rest} more)` : "");
  return out.length > MAX_COMMAND ? out.slice(0, MAX_COMMAND - 1) + "…" : out;
}

/**
 * Turns an absolute path into a path relative to the repository root, using forward slashes.
 * Returns null for paths outside the repository: those are counted but not named.
 */
export function relativePath(filePath, root) {
  if (typeof filePath !== "string" || !filePath || typeof root !== "string" || !root) return null;
  const f = normalize(filePath);
  const r = normalize(root);
  if (f === null || r === null) return null;
  // Windows paths compare case-insensitively.
  const fold = (p) => (/^[A-Za-z]:\//.test(p) ? p.toLowerCase() : p);
  if (!fold(f).startsWith(fold(r) + "/")) return null;
  const rel = f.slice(r.length + 1);
  return rel && !rel.split("/").includes("..") ? rel : null;
}

/**
 * Forward slashes, no trailing slash, "." and ".." resolved. Returns null for relative paths and
 * for paths that climb above their root, so nothing outside the repository can pass as inside it.
 */
function normalize(p) {
  const s = p.replace(/\\/g, "/");
  const m = s.match(/^([A-Za-z]:)?\//);
  if (!m) return null;
  const prefix = s.slice(0, m[0].length - 1);
  const out = [];
  for (const part of s.slice(m[0].length).split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(part);
  }
  return `${prefix}/${out.join("/")}`;
}

/** Finds a Jira work item key such as PAY-12 in a branch name like `feature/PAY-12-refunds`. */
export function issueKeyFromBranch(branch) {
  if (typeof branch !== "string") return null;
  const m = branch.match(/(?:^|[^A-Za-z0-9])([A-Z][A-Z0-9_]{1,9}-[1-9][0-9]{0,8})(?![0-9])/);
  return m ? m[1] : null;
}

/**
 * Reads transcript objects (already parsed from JSONL) and returns the receipt body.
 *
 * @param {object[]} entries   transcript lines, in file order
 * @param {object}   opts
 * @param {string}   opts.sessionId
 * @param {string}   opts.root      repository root (absolute)
 * @param {string}   [opts.issueKey]
 * @param {string}   [opts.branch]
 * @param {string}   [opts.toolVersion]
 */
export function summarize(entries, { sessionId, root, issueKey = null, branch = null, toolVersion = null }) {
  // Claude Code may write one assistant message over several lines that share message.id and
  // repeat the same usage object. Count each message once.
  const usageById = new Map();
  const toolUses = new Map(); // tool_use id -> { name, input, at }
  const results = new Map(); // tool_use id -> { isError, at }
  let first = null;
  let last = null;
  let version = toolVersion;
  let lastBranch = branch;

  // Subagent lines are marked isSidechain. Mixed into a main transcript they belong to another
  // session and are skipped. A file made only of them is a subagent's own transcript: count it.
  const turns = entries.filter((e) => e && (e.type === "assistant" || e.type === "user"));
  const subagentFile = turns.length > 0 && turns.every((e) => e.isSidechain === true);

  for (const e of entries) {
    if (!e || typeof e !== "object") continue;
    if (e.type !== "assistant" && e.type !== "user") continue;
    if (e.isSidechain && !subagentFile) continue;
    const at = typeof e.timestamp === "string" ? e.timestamp : null;
    if (at) {
      if (!first || at < first) first = at;
      if (!last || at > last) last = at;
    }
    if (!version && typeof e.version === "string") version = e.version;
    if (typeof e.gitBranch === "string" && e.gitBranch && e.gitBranch !== "HEAD") lastBranch = e.gitBranch;

    const msg = e.message || {};
    const content = Array.isArray(msg.content) ? msg.content : [];

    if (e.type === "assistant") {
      if (msg.usage && typeof msg.model === "string" && msg.model !== "<synthetic>") {
        const id = msg.id || e.uuid;
        usageById.set(id, { model: msg.model, usage: msg.usage });
      }
      for (const b of content) {
        if (b && b.type === "tool_use" && typeof b.id === "string") {
          toolUses.set(b.id, { name: b.name, input: b.input || {}, at });
        }
      }
    } else {
      for (const b of content) {
        if (b && b.type === "tool_result" && typeof b.tool_use_id === "string") {
          // The output is read here only to find a test summary line; it is not kept.
          results.set(b.tool_use_id, { isError: b.is_error === true, at, output: resultText(b, e) });
        }
      }
    }
  }

  // Tokens per model.
  const models = new Map();
  for (const { model, usage } of usageById.values()) {
    const m = models.get(model) || { model, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, messages: 0 };
    m.input += toInt(usage.input_tokens);
    m.output += toInt(usage.output_tokens);
    m.cacheRead += toInt(usage.cache_read_input_tokens);
    m.cacheWrite += toInt(usage.cache_creation_input_tokens);
    m.messages += 1;
    models.set(model, m);
  }

  // Files edited and test runs. Only tool calls that got a result count: a call that was
  // refused or interrupted never ran.
  const files = new Map();
  let outsideRepo = 0;
  const tests = [];
  let commands = 0;
  let failedCommands = 0;
  for (const [id, use] of toolUses) {
    const res = results.get(id);
    if (!res) continue;
    if (use.name in EDIT_TOOLS) {
      if (res.isError) continue;
      const rel = relativePath(use.input[EDIT_TOOLS[use.name]], root);
      if (rel === null) outsideRepo += 1;
      else files.set(rel, (files.get(rel) || 0) + 1);
    } else if (use.name === "Bash" && typeof use.input.command === "string") {
      commands += 1;
      if (res.isError) failedCommands += 1;
      const seg = testSegment(use.input.command);
      if (seg) {
        // Evidence can only make the result worse, never better:
        //  1. A visible non-zero exit status is a failure, whatever the output says.
        //  2. Otherwise the runner's last summary line decides (it can turn exit 0 into a failure,
        //     and it is the only evidence when a pipe hides the exit status).
        //  3. Piped and no summary: unknown, not "passed".
        //  4. Exit 0, not piped, no summary: passed by exit status.
        const counts = parseTestCounts(res.output);
        const piped = exitHidden(use.input.command, seg);
        let passed;
        let source;
        if (!piped && res.isError) {
          passed = false;
          source = "exit";
        } else if (counts) {
          passed = counts.failed > 0 ? false : counts.passed > 0 ? true : null;
          source = "summary";
        } else if (piped) {
          passed = null;
          source = "unknown";
        } else {
          passed = true;
          source = "exit";
        }
        tests.push({
          command: cleanCommand(seg),
          passed,
          counts: counts || null,
          source,
          // The exit status belongs to the whole command line; with other steps chained in, a
          // failure may come from one of them.
          chained: seg !== use.input.command.trim(),
          at: res.at || use.at,
        });
      }
    }
  }
  tests.sort((a, b) => String(a.at).localeCompare(String(b.at)));

  const key = issueKey || issueKeyFromBranch(lastBranch);
  return {
    v: RECEIPT_VERSION,
    tool: "claude-code",
    toolVersion: version || null,
    sessionId,
    issueKey: key,
    branch: lastBranch || null,
    startedAt: first,
    lastActivityAt: last,
    models: [...models.values()].sort((a, b) => b.output - a.output),
    files: [...files.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(0, MAX_FILES)
      .map(([path, edits]) => ({ path, edits })),
    filesTotal: files.size,
    filesOutsideRepo: outsideRepo,
    commands: { total: commands, failed: failedCommands },
    tests: tests.slice(-MAX_TESTS),
    testsTotal: tests.length,
  };
}

/** Parses JSONL text, skipping lines that are not valid JSON (a line may be half-written). */
export function parseJsonl(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // ignore partial lines
    }
  }
  return out;
}

/** Text of a tool result: the structured stdout/stderr when present, else the content blocks. */
function resultText(block, entry) {
  const parts = [];
  const tur = entry && entry.toolUseResult;
  if (tur && typeof tur === "object") {
    if (typeof tur.stdout === "string") parts.push(tur.stdout);
    if (typeof tur.stderr === "string") parts.push(tur.stderr);
  }
  const c = block.content;
  if (typeof c === "string") parts.push(c);
  else if (Array.isArray(c)) for (const x of c) if (x && typeof x.text === "string") parts.push(x.text);
  return parts.join("\n");
}

function toInt(n) {
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
