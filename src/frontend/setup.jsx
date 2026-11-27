/**
 * Admin setup page: everything needed to connect Claude Code, and a way to try the whole path
 * without it.
 */

import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  CodeBlock,
  DynamicTable,
  Heading,
  Inline,
  Label,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
} from "@forge/react";
import { invoke } from "@forge/bridge";

const when = (iso) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "");

function hookSettings(url) {
  return `# 1. Environment variables (PowerShell; use export on macOS/Linux)
setx AGENT_RECEIPTS_URL "${url}"
setx AGENT_RECEIPTS_TOKEN "<the token from step 2>"

# 2. ~/.claude/settings.json
{
  "hooks": {
    "Stop": [
      { "hooks": [ { "type": "command", "command": "node /path/to/hook/agent-receipt.mjs" } ] }
    ]
  }
}

# 3. Work on a branch named after the work item, e.g. PAY-7-refunds`;
}

function App() {
  const [setup, setSetup] = useState(null);
  const [token, setToken] = useState(null);
  const [issueKey, setIssueKey] = useState("");
  const [replay, setReplay] = useState(null);
  const [first, setFirst] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  const load = () => invoke("getSetup").then(setSetup, (e) => setError(String(e?.message || e)));
  useEffect(() => {
    load();
  }, []);

  const run = async (name, fn) => {
    setBusy(name);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(String(e?.message || e));
    } finally {
      setBusy(null);
    }
  };

  const createToken = () =>
    run("token", async () => {
      const r = await invoke("rotateToken");
      if (r.error) setError(r.error);
      else {
        setToken(r.token);
        await load();
      }
    });

  const sendRecorded = () =>
    run("replay", async () => {
      const r = await invoke("replay", { issueKey });
      if (r.error) setError(r.error);
      else {
        setReplay(r);
        // Remember where the first part went, so the follow-up continues the same session.
        setFirst(r.status === 200 ? { issueKey: r.sent.issueKey, sessionId: r.sent.sessionId } : null);
        await load();
      }
    });

  const sendFollowUp = () =>
    run("followUp", async () => {
      const r = await invoke("replay", { issueKey: first.issueKey, sessionId: first.sessionId, part: "followUp" });
      if (r.error) setError(r.error);
      else {
        setReplay(r);
        await load();
      }
    });

  if (setup && setup.error) return <SectionMessage appearance="error"><Text>{setup.error}</Text></SectionMessage>;
  if (!setup) return error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : <Spinner label="Loading" />;

  const rows = setup.recent.map((e, i) => ({
    key: String(i),
    cells: [
      { key: "at", content: when(e.at) },
      { key: "status", content: <Lozenge appearance={e.status === 200 ? "success" : "removed"}>{String(e.status)}</Lozenge> },
      { key: "item", content: e.issueKey || "" },
      { key: "reason", content: e.reason },
    ],
  }));

  return (
    <Stack space="space.300">
      {/* Jira already shows the page title "Agent Receipts" above this. */}
      <Text>
        Claude Code sends a receipt after each turn: files it edited, test commands and their results, tokens used. No prompts, no
        command output, no file contents. Receipts appear on the work item named in the branch.
      </Text>
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}

      <Stack space="space.100">
        <Heading as="h3">1. Web trigger URL</Heading>
        <CodeBlock text={setup.url} language="text" showLineNumbers={false} />
      </Stack>

      <Stack space="space.100">
        <Heading as="h3">2. Ingest token</Heading>
        <Text>{setup.hasToken ? "A token exists. Replacing it stops every hook that uses the old one." : "No token yet. Receipts are refused until one exists."}</Text>
        <Inline>
          <LoadingButton appearance={setup.hasToken ? "default" : "primary"} isLoading={busy === "token"} onClick={createToken}>
            {setup.hasToken ? "Replace token" : "Create token"}
          </LoadingButton>
        </Inline>
        {token && (
          <SectionMessage appearance="warning" title="Copy the token now">
            <Stack space="space.100">
              <Text>It is shown once. Agent Receipts keeps it in encrypted storage and cannot show it again.</Text>
              <CodeBlock text={token} language="text" showLineNumbers={false} />
            </Stack>
          </SectionMessage>
        )}
      </Stack>

      <Stack space="space.100">
        <Heading as="h3">3. Connect Claude Code</Heading>
        <Text>Copy the hook folder from the app's repository, then:</Text>
        <CodeBlock text={hookSettings(setup.url)} language="text" showLineNumbers={false} />
      </Stack>

      <Stack space="space.100">
        <Heading as="h3">Try it without Claude Code</Heading>
        <Text>
          Sends a recorded Claude Code session ({setup.recorded.testsTotal} test runs, {setup.recorded.filesTotal} files) to the web
          trigger above with your token, exactly as the hook does. The receipt then shows on the work item you name.
        </Text>
        <Stack space="space.050">
          <Label labelFor="issue-key">Work item key</Label>
          <Inline space="space.100" alignBlock="center">
            {/* Uncontrolled on purpose: a controlled UI Kit Textfield drops keystrokes while the
                value round-trips over the bridge (typing "PAY-15" left "55"). */}
            <Textfield id="issue-key" placeholder="PAY-7" onChange={(e) => setIssueKey(e.target.value)} />
            <LoadingButton appearance="primary" isLoading={busy === "replay"} isDisabled={!issueKey.trim()} onClick={sendRecorded}>
              Send recorded session
            </LoadingButton>
          </Inline>
        </Stack>
        {first && (
          <Stack space="space.100">
            <Text>
              Later the same day, a review asked the agent for one more change, and it ran the tests twice more ({setup.followUp.testsTotal} runs
              in all). Approve the receipt on {first.issueKey} first if you want to see how the panel marks a receipt that changed after
              approval, then send the rest of the session.
            </Text>
            <Inline>
              <LoadingButton isLoading={busy === "followUp"} onClick={sendFollowUp}>
                Send what the agent did next
              </LoadingButton>
            </Inline>
          </Stack>
        )}
        {replay && (
          <Stack space="space.100">
            <Text>
              Web trigger answered {replay.status}: {replay.response}
            </Text>
            <CodeBlock text={JSON.stringify(replay.sent, null, 2)} language="json" />
          </Stack>
        )}
      </Stack>

      <Stack space="space.100">
        <Heading as="h3">Recent sends</Heading>
        {rows.length === 0 ? (
          <Text>Nothing received yet.</Text>
        ) : (
          <DynamicTable
            head={{ cells: [{ key: "at", content: "Time" }, { key: "status", content: "Result" }, { key: "item", content: "Work item" }, { key: "reason", content: "Note" }] }}
            rows={rows}
          />
        )}
      </Stack>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
