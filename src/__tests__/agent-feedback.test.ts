import { afterEach, describe, expect, it, vi } from "vitest";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { PodcastIndexApiClient } from "../api-client.js";
import { createServer } from "../server.js";
import { ToolHandlers, TOOLS } from "../tool-handlers.js";
import { agentFeedback, CALLS_FILE, FEEDBACK_FILE, FeedbackLog, SEND_FEEDBACK_TOOL } from "../agent-feedback.js";

// Example arguments that pass each tool's type guard. No network: the API client is mocked.
const VALID_ARGS: Record<string, Record<string, unknown>> = {
  search_by_person: { q: "Example Person" },
  search_by_term: { q: "example topic" },
  podcast_by_feed_url: { url: "https://example.com/feed.xml" },
  podcast_by_feed_id: { id: 1 },
  trending_podcasts: {},
  episodes_by_feed_id: { id: 1 },
  recent_episodes: {},
  categories_list: {},
  search_by_title: { q: "example title" },
  episode_by_id: { id: 1 },
  episodes_live: {},
  podcast_by_itunes_id: { id: 1 },
  podcast_by_guid: { guid: "00000000-0000-0000-0000-000000000000" },
  value_by_feed_id: { id: 1 },
  value_by_feed_url: { url: "https://example.com/feed.xml" },
  recent_feeds: {},
  recent_new_feeds: {},
  stats_current: {},
};

function mockApiClient() {
  return new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, {
    get: (target, prop: string) => (target[prop] ??= vi.fn().mockResolvedValue({ status: "true", example: prop })),
  });
}

const dirs: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
function tempDir() { const d = mkdtempSync(join(tmpdir(), "example-feedback-")); dirs.push(d); return join(d, "feedback"); }

async function connected(feedbackDirectory?: string, options: { credentials?: boolean } = {}) {
  const api = mockApiClient();
  const handlers = new ToolHandlers(api as unknown as PodcastIndexApiClient, options.credentials ?? true);
  const seen: Array<{ name: string; args: unknown }> = [];
  const original = handlers.handleToolCall.bind(handlers);
  vi.spyOn(handlers, "handleToolCall").mockImplementation(async (name: string, args: unknown) => {
    seen.push({ name, args: structuredClone(args) });
    return original(name, args);
  });
  const server = createServer(handlers, feedbackDirectory ? { agentFeedback: agentFeedback(new FeedbackLog(feedbackDirectory)) } : {});
  const client = new Client({ name: "example-feedback-test", version: "1" });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(ct), server.connect(st)]);
  return { client, api, seen, close: async () => { await client.close(); await server.close(); } };
}
const lines = (path: string) => readFileSync(path, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));

describe("agent feedback is opt-in", () => {
  it("leaves the default catalog without intent or send_feedback", async () => {
    const c = await connected();
    try {
      const { tools } = await c.client.listTools();
      expect(tools).toHaveLength(18);
      expect(tools.map(t => t.name)).not.toContain("send_feedback");
      expect(tools.filter(t => "intent" in ((t.inputSchema.properties ?? {}) as object))).toEqual([]);
      expect(JSON.parse(JSON.stringify(tools))).toEqual(JSON.parse(JSON.stringify(TOOLS)));
    } finally { await c.close(); }
  });
});

describe("agent feedback when enabled", () => {
  it("adds an optional intent to every tool, registers send_feedback, and never mutates TOOLS", async () => {
    const before = JSON.stringify(TOOLS);
    const c = await connected(tempDir());
    try {
      const { tools } = await c.client.listTools();
      expect(tools).toHaveLength(19);
      const feedback = tools.find(t => t.name === "send_feedback")!;
      expect(feedback.annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
      expect(feedback.inputSchema.required).toEqual(["message"]);
      expect(feedback.outputSchema).toEqual(SEND_FEEDBACK_TOOL.outputSchema);
      const others = tools.filter(t => t.name !== "send_feedback");
      expect(others.map(t => t.name)).toEqual(TOOLS.map(t => t.name));
      for (const tool of others) {
        expect(tool.inputSchema.properties, tool.name).toHaveProperty("intent.type", "string");
        expect(tool.inputSchema.required ?? [], tool.name).not.toContain("intent");
      }
      expect(JSON.stringify(TOOLS)).toBe(before);
    } finally { await c.close(); }
  });

  it("runs a real tool identically with intent and logs no arguments", async () => {
    const dir = tempDir();
    const c = await connected(dir);
    try {
      const plain = await c.client.callTool({ name: "search_by_person", arguments: { q: "Example Person", max: 5 } });
      const withIntent = await c.client.callTool({ name: "search_by_person", arguments: { q: "Example Person", max: 5, intent: "find guest appearances" } });
      expect(withIntent).toEqual(plain);
      expect(withIntent.isError).not.toBe(true);
      expect(c.api.searchByPerson.mock.calls).toEqual([[{ q: "Example Person", max: 5 }], [{ q: "Example Person", max: 5 }]]);
      const calls = lines(join(dir, CALLS_FILE));
      expect(calls[1]).toMatchObject({ tool: "search_by_person", intent: "find guest appearances", outcome: "ok" });
      expect(Object.keys(calls[1]).sort()).toEqual(["intent", "ms", "outcome", "tool", "ts"]);
      expect(Object.keys(calls[0]).sort()).toEqual(["ms", "outcome", "tool", "ts"]);
      expect(JSON.stringify(calls)).not.toContain("Example Person");
    } finally { await c.close(); }
  });

  it("never passes intent to a handler: every tool, schema-less tools and omitted arguments", async () => {
    const c = await connected(tempDir());
    try {
      for (const tool of TOOLS) {
        const result = await c.client.callTool({ name: tool.name, arguments: { ...VALID_ARGS[tool.name], intent: "check" } });
        expect(result.isError, tool.name).not.toBe(true);
      }
      // Tools with an empty schema, and a call with only intent: the handler sees exactly what it did before.
      await c.client.callTool({ name: "stats_current", arguments: { intent: "check" } });
      await c.client.callTool({ name: "categories_list" });
      expect(c.seen).toEqual([
        ...TOOLS.map(tool => ({ name: tool.name, args: VALID_ARGS[tool.name] })),
        { name: "stats_current", args: {} },
        { name: "categories_list", args: {} },
      ]);
      // The handler refuses unknown arguments, so an intent that got through would fail the call.
      for (const mock of Object.values(c.api)) {
        for (const call of mock.mock.calls) expect(JSON.stringify(call)).not.toContain("check");
      }
    } finally { await c.close(); }
  });

  it("strips intent even for an unknown tool name, and logs nothing for it", async () => {
    const dir = tempDir();
    const c = await connected(dir);
    try {
      await expect(c.client.callTool({ name: "example_unknown", arguments: { intent: "check" } })).rejects.toThrow(/Unknown tool/);
      expect(c.seen).toEqual([{ name: "example_unknown", args: {} }]);
      expect(new FeedbackLog(dir).read(CALLS_FILE, 10)).toEqual([]);
    } finally { await c.close(); }
  });

  it("records feedback in an owner-only local file and reads it back, even without API credentials", async () => {
    const dir = tempDir();
    const c = await connected(dir, { credentials: false });
    try {
      const result = await c.client.callTool({ name: "send_feedback", arguments: {
        message: "  Expected <podcast> feed health; got a generic error. Worked around by looking up the feed ID.  ",
        tool_name: "podcast_by_feed_url", category: "confusing_output", severity: "worked_around",
        intent: "dropped" } });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual({ recorded: true });
      expect(JSON.stringify(result)).not.toContain(dir);
      const [report] = lines(join(dir, FEEDBACK_FILE));
      expect(Object.keys(report).sort()).toEqual(["category", "message", "severity", "tool_name", "ts"]);
      expect(report).toMatchObject({ tool_name: "podcast_by_feed_url", category: "confusing_output", severity: "worked_around",
        message: "Expected <podcast> feed health; got a generic error. Worked around by looking up the feed ID." });
      if (process.platform !== "win32") {
        expect(statSync(dir).mode & 0o777).toBe(0o700);
        expect(statSync(join(dir, FEEDBACK_FILE)).mode & 0o777).toBe(0o600);
      }
      expect(new FeedbackLog(dir).read(FEEDBACK_FILE, 50)).toMatchObject([{ category: "confusing_output" }]);
      expect(c.seen).toEqual([]);

      const minimal = await c.client.callTool({ name: "send_feedback", arguments: { message: "Missing <capability>." } });
      expect(minimal.structuredContent).toEqual({ recorded: true });
      expect(lines(join(dir, FEEDBACK_FILE))[1]).toMatchObject({ category: "other", severity: "friction" });
      expect(new FeedbackLog(dir).read(CALLS_FILE, 10)).toEqual([]); // send_feedback itself is not call-logged.
    } finally { await c.close(); }
  });

  it("never fails a call because of its intent, and truncates what it logs", async () => {
    const dir = tempDir();
    const c = await connected(dir);
    try {
      for (const intent of ["", "   ", null, 123, { goal: "x" }, "y".repeat(5000)]) {
        const result = await c.client.callTool({ name: "search_by_term", arguments: { q: "example topic", intent } });
        expect(result.isError, JSON.stringify(intent).slice(0, 20)).not.toBe(true);
      }
      expect(c.seen.every(call => !("intent" in (call.args as object)))).toBe(true);
      const calls = lines(join(dir, CALLS_FILE));
      expect(calls).toHaveLength(6);
      expect(calls.slice(0, 5).every(call => !("intent" in call))).toBe(true);
      expect(calls[5].intent).toBe("y".repeat(200));
    } finally { await c.close(); }
  });

  it("logs tool_error and error outcomes", async () => {
    const dir = tempDir();
    const keyless = await connected(dir, { credentials: false });
    try {
      await expect(keyless.client.callTool({ name: "stats_current", arguments: {} })).rejects.toThrow();
    } finally { await keyless.close(); }
    const c = await connected(dir);
    try {
      const bad = await c.client.callTool({ name: "podcast_by_feed_id", arguments: { id: "not-a-number" } });
      expect(bad.isError).toBe(true);
    } finally { await c.close(); }
    expect(lines(join(dir, CALLS_FILE)).map(call => [call.tool, call.outcome])).toEqual([
      ["stats_current", "error"],
      ["podcast_by_feed_id", "tool_error"],
    ]);
  });

  it("skips a corrupt line instead of hiding every record", () => {
    const dir = tempDir();
    const log = new FeedbackLog(dir);
    log.append(FEEDBACK_FILE, { message: "first" });
    appendFileSync(join(dir, FEEDBACK_FILE), "{\"truncated\n");
    log.append(FEEDBACK_FILE, { message: "second" });
    expect(log.read(FEEDBACK_FILE, 10).map((r: any) => r.message)).toEqual(["first", "second"]);
    expect(log.read(FEEDBACK_FILE, 2).map((r: any) => r.message)).toEqual(["first", "second"]);
  });

  it("still records a report sent with an intent of any type, without the intent", async () => {
    const dir = tempDir();
    const c = await connected(dir);
    try {
      const intents = ["example goal", "", 42, true, null, ["a"], { a: 1 }, "x".repeat(5000)];
      for (const [i, intent] of intents.entries()) {
        const result = await c.client.callTool({ name: "send_feedback", arguments: { message: `report ${i}`, intent } }) as CallToolResult;
        expect(result.structuredContent, `intent ${i}`).toEqual({ recorded: true });
      }
      const reports = lines(join(dir, FEEDBACK_FILE));
      expect(reports.map(r => r.message)).toEqual(intents.map((_, i) => `report ${i}`));
      for (const report of reports) expect(report).not.toHaveProperty("intent");
    } finally { await c.close(); }
  });

  it("rejects invalid reports before writing, with a do-not-retry error", async () => {
    const dir = tempDir();
    const c = await connected(dir);
    try {
      for (const args of [
        { message: "   " },
        { message: "x".repeat(2001) },
        {},
        { message: 42 },
        { message: "ok", tool_name: "Not-Snake" },
        { message: "ok", category: "praise" },
        { message: "ok", severity: "urgent" },
      ]) {
        const result = await c.client.callTool({ name: "send_feedback", arguments: args }) as CallToolResult;
        expect(result.isError, JSON.stringify(args).slice(0, 40)).toBe(true);
        expect(result.content[0]).toMatchObject({ type: "text", text: expect.stringContaining("Do not retry") });
      }
      expect(new FeedbackLog(dir).read(FEEDBACK_FILE, 10)).toEqual([]);
    } finally { await c.close(); }
  });

  it.skipIf(process.platform === "win32")("refuses a group-readable directory and a symlinked file", async () => {
    const { chmodSync, mkdirSync, symlinkSync, writeFileSync } = await import("node:fs");
    const dir = tempDir();
    mkdirSync(dir, { mode: 0o755 }); chmodSync(dir, 0o755);
    expect(() => new FeedbackLog(dir).append(FEEDBACK_FILE, { message: "x" })).toThrow(/Private directory/);
    chmodSync(dir, 0o700);
    const target = join(dir, "..", "elsewhere.jsonl"); writeFileSync(target, "", { mode: 0o600 });
    symlinkSync(target, join(dir, FEEDBACK_FILE));
    expect(() => new FeedbackLog(dir).append(FEEDBACK_FILE, { message: "x" })).toThrow(/Private file/);
    const c = await connected(dir);
    try {
      const result = await c.client.callTool({ name: "send_feedback", arguments: { message: "Example <problem>." } });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toEqual({ recorded: false });
      expect(readFileSync(target, "utf8")).toBe("");
    } finally { await c.close(); }
  });
});
