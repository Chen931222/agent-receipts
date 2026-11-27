import { describe, expect, it } from "vitest";
import { handleIngest, sameToken } from "../src/ingest.js";

const receipt = {
  v: 1,
  tool: "claude-code",
  sessionId: "0f8e2a4c-1111-2222-3333-444455556666",
  issueKey: "PAY-7",
  startedAt: "2026-11-26T06:00:00.000Z",
  lastActivityAt: "2026-11-26T06:41:00.000Z",
  models: [{ model: "claude-opus-5-5", input: 1, output: 2, cacheRead: 3, cacheWrite: 4, messages: 1 }],
  files: [{ path: "src/a.js", edits: 1 }],
  commands: { total: 1, failed: 0 },
  tests: [{ command: "npm test", passed: true, at: "2026-11-26T06:40:00.000Z" }],
};

function deps(over = {}) {
  const calls = { log: [], upsert: [] };
  return {
    calls,
    getToken: async () => "s3cret-token-value",
    issueOfSession: async () => null,
    projectOf: async (k) => (k === "PAY-7" ? "PAY" : null),
    upsert: async (row) => {
      calls.upsert.push(row);
      return 12;
    },
    log: async (e) => {
      calls.log.push(e);
    },
    now: () => "2026-11-26T06:41:05.000Z",
    ...over,
  };
}

const req = (body, token = "s3cret-token-value", method = "POST") => ({
  method,
  headers: { authorization: [`Bearer ${token}`], "content-type": ["application/json"] },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

describe("handleIngest", () => {
  it("stores a valid receipt and answers with its label", async () => {
    const d = deps();
    const res = await handleIngest(req(receipt), d);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true, receipt: "AR-12", issueKey: "PAY-7" });
    expect(d.calls.upsert[0]).toMatchObject({ projectKey: "PAY", now: "2026-11-26T06:41:05.000Z" });
    expect(d.calls.upsert[0].digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses a wrong or missing token before reading the body", async () => {
    const d = deps();
    expect((await handleIngest(req(receipt, "nope"), d)).statusCode).toBe(401);
    expect((await handleIngest({ method: "POST", headers: {}, body: "{}" }, d)).statusCode).toBe(401);
    expect(d.calls.upsert).toEqual([]);
  });

  it("refuses everything until an admin has created a token", async () => {
    const d = deps({ getToken: async () => null });
    expect((await handleIngest(req(receipt, ""), d)).statusCode).toBe(503);
  });

  it("refuses bad JSON, oversized bodies, invalid receipts and unknown work items", async () => {
    const d = deps();
    expect((await handleIngest(req("{not json"), d)).statusCode).toBe(400);
    expect((await handleIngest(req("x".repeat(70000)), d)).statusCode).toBe(413);
    expect((await handleIngest(req({ ...receipt, files: [{ path: "/etc/passwd", edits: 1 }] }), d)).statusCode).toBe(400);
    expect((await handleIngest(req({ ...receipt, issueKey: "OPS-1" }), d)).statusCode).toBe(404);
    expect((await handleIngest(req(receipt, undefined, "GET"), d)).statusCode).toBe(405);
    expect(d.calls.upsert).toEqual([]);
    expect(d.calls.log.map((l) => l.status)).toEqual([400, 413, 400, 404, 405]);
  });

  it("keeps a session on the work item it first reported to", async () => {
    const d = deps({ issueOfSession: async () => "PAY-3" });
    const res = await handleIngest(req(receipt), d);
    expect(res.statusCode).toBe(409);
    expect(d.calls.upsert).toEqual([]);
    const same = deps({ issueOfSession: async () => "PAY-7" });
    expect((await handleIngest(req(receipt), same)).statusCode).toBe(200);
  });

  it("does not fail the request when logging fails", async () => {
    const d = deps({ log: async () => Promise.reject(new Error("db down")) });
    expect((await handleIngest(req(receipt), d)).statusCode).toBe(200);
  });
});

describe("sameToken", () => {
  it("matches only identical non-empty strings", () => {
    expect(sameToken("abc", "abc")).toBe(true);
    expect(sameToken("abc", "abd")).toBe(false);
    expect(sameToken("", "")).toBe(false);
    expect(sameToken(undefined, "abc")).toBe(false);
  });
});
