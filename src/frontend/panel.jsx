/**
 * Work item panel: one receipt per agent session that reported on this work item.
 *
 * The first thing a reviewer reads is the verdict (last test run, then approval). Below it: the
 * test runs in order, the files the agent edited, the tokens, and the approval with who gave it.
 * Every value comes from the resolver; nothing is computed or guessed here.
 */

import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Box,
  Code,
  Inline,
  List,
  ListItem,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  xcss,
} from "@forge/react";
import { invoke } from "@forge/bridge";

const TONE = { danger: "removed", warning: "moved", success: "success", info: "inprogress" };
const num = (n) => Number(n || 0).toLocaleString("en-US");
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "unknown time");

const card = xcss({
  borderColor: "color.border",
  borderStyle: "solid",
  borderWidth: "border.width",
  borderRadius: "border.radius",
  padding: "space.150",
});

function TestRuns({ tests, total }) {
  if (tests.length === 0) {
    return <Text>No test command ran in this session.</Text>;
  }
  const shown = tests.slice(-5);
  const earlier = total - shown.length;
  return (
    <Stack space="space.050">
      {earlier > 0 && <Text>{earlier} earlier run{earlier === 1 ? "" : "s"} not shown.</Text>}
      {shown.map((t, i) => (
        <Inline key={i} space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance={t.passed === true ? "success" : t.passed === false ? "removed" : "moved"}>
            {t.passed === true ? "passed" : t.passed === false ? "failed" : "unknown"}
          </Lozenge>
          <Code>{t.command}</Code>
          <Text>
            {t.text}, {when(t.at)}
          </Text>
        </Inline>
      ))}
    </Stack>
  );
}

function Files({ r }) {
  if (r.filesTotal === 0 && r.filesOutsideRepo === 0) return <Text>No files edited.</Text>;
  const shown = r.files.slice(0, 8);
  return (
    <Stack space="space.050">
      <List type="unordered">
        {shown.map((f) => (
          <ListItem key={f.path}>
            <Code>{f.path}</Code>
            {f.edits > 1 ? ` (${f.edits} edits)` : ""}
          </ListItem>
        ))}
      </List>
      {r.filesTotal > shown.length && <Text>and {r.filesTotal - shown.length} more.</Text>}
      {r.filesOutsideRepo > 0 && (
        <Text>
          {r.filesOutsideRepo} edit{r.filesOutsideRepo === 1 ? "" : "s"} outside the repository (counted, not named).
        </Text>
      )}
    </Stack>
  );
}

function Approval({ r, onApprove, busy }) {
  if (r.approval === "approved") {
    return <Text>Approved by {r.approvedBy}, {when(r.approvedAt)}. The approval is a comment on this work item.</Text>;
  }
  return (
    <Stack space="space.100">
      {r.approval === "changed" && (
        <SectionMessage appearance="warning" title="The session went on after it was approved">
          <Text>
            {r.approvedBy} approved an earlier state of this receipt on {when(r.approvedAt)}. Review the changes and approve again.
          </Text>
        </SectionMessage>
      )}
      <Inline>
        <LoadingButton appearance={r.tests.state === "passing" ? "primary" : "default"} isLoading={busy} onClick={() => onApprove(r)}>
          {r.approval === "changed" ? "Approve again" : "Approve this receipt"}
        </LoadingButton>
      </Inline>
    </Stack>
  );
}

function Receipt({ r, onApprove, busy }) {
  return (
    <Box xcss={card}>
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance={TONE[r.verdict.tone]} isBold>
            {r.verdict.text}
          </Lozenge>
          <Strong>{r.label}</Strong>
          <Text>
            Claude Code{r.toolVersion ? ` ${r.toolVersion}` : ""} · {r.models.join(", ") || "model unknown"} · {when(r.startedAt)}
            {/* A session can sit idle for hours between turns, so a long span is shown as a range,
                not as minutes of work. */}
            {r.minutes === null ? "" : r.minutes < 1 ? ", under a minute" : r.minutes <= 90 ? `, ${r.minutes} min` : ` to ${when(r.lastActivityAt)}`}
          </Text>
        </Inline>
        <Stack space="space.050">
          <Strong>Tests</Strong>
          <TestRuns tests={r.runs} total={r.tests.runs} />
        </Stack>
        <Stack space="space.050">
          <Strong>Files changed: {r.filesTotal}</Strong>
          <Files r={r} />
        </Stack>
        <Text>
          Tokens: {num(r.tokens.output)} output, {num(r.tokens.input + r.tokens.cacheRead + r.tokens.cacheWrite)} input (including cache).
          Commands run: {r.commands.total}, of which {r.commands.failed} failed.
        </Text>
        <Approval r={r} onApprove={onApprove} busy={busy} />
      </Stack>
    </Box>
  );
}

function App() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    invoke("getPanel").then(setData, (e) => setError(String(e?.message || e)));
  }, []);

  // Sends the digest of the receipt on screen, so the approval is for what the reviewer saw.
  const approve = async (r) => {
    setBusy(r.id);
    setError(null);
    try {
      const next = await invoke("approve", { receiptId: r.id, digest: r.digest });
      if (next.error) setError(next.error);
      if (next.receipts) setData(next);
    } catch (e) {
      setError(String(e?.message || e));
    } finally {
      setBusy(null);
    }
  };

  if (error && !data) return <SectionMessage appearance="error" title="Could not load receipts"><Text>{error}</Text></SectionMessage>;
  if (!data) return <Spinner label="Loading receipts" />;
  if (data.error) return <SectionMessage appearance="error"><Text>{data.error}</Text></SectionMessage>;

  return (
    <Stack space="space.200">
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {data.receipts.length === 0 ? (
        <Text>
          No agent session has reported on {data.issueKey} yet. A Claude Code session reports here when it runs on a branch named after
          this work item, such as {data.issueKey}-short-description.
        </Text>
      ) : (
        data.receipts.map((r) => <Receipt key={r.id} r={r} onApprove={approve} busy={busy === r.id} />)
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
