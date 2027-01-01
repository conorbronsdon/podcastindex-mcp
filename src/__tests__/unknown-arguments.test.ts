import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { PodcastIndexApiClient } from "../api-client.js";
import { agentFeedback, FEEDBACK_FILE, FeedbackLog } from "../agent-feedback.js";
import { createServer } from "../server.js";
import { ToolHandlers } from "../tool-handlers.js";

const EXAMPLES: Record<string, unknown> = {
  q: "example", id: 1, url: "https://example.com/feed.xml", guid: "example-guid", message: "example report",
};

/** The required arguments of a tool, read from its advertised schema so a new tool is covered too. */
function validArgs(tool: Tool): Record<string, unknown> {
  return Object.fromEntries((tool.inputSchema.required ?? []).map((key) => {
    expect(EXAMPLES, `add an example value for ${tool.name}.${key}`).toHaveProperty(key);
    return [key, EXAMPLES[key]];
  }));
}

describe.each([{ flag: "off", count: 18 }, { flag: "on", count: 19 }])("unknown arguments, agent feedback $flag", ({ flag, count }) => {
  let dir: string;
  let log: FeedbackLog;
  let request: ReturnType<typeof vi.fn>;
  let client: Client;
  let tools: Tool[];

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "example-unknown-args-"));
    log = new FeedbackLog(join(dir, "feedback"));
    request = vi.fn().mockResolvedValue({ status: "true" });
    const api = new Proxy({}, { get: () => request }) as unknown as PodcastIndexApiClient;
    const server = createServer(new ToolHandlers(api), flag === "on" ? { agentFeedback: agentFeedback(log) } : {});
    client = new Client({ name: "example", version: "1" });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(ct), server.connect(st)]);
    ({ tools } = await client.listTools());
  });
  afterEach(async () => { await client.close(); rmSync(dir, { recursive: true, force: true }); });

  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args }) as CallToolResult;
    return { isError: result.isError === true, text: (result.content[0] as { text: string }).text };
  };

  it("every tool advertises additionalProperties: false", () => {
    expect(tools).toHaveLength(count);
    for (const tool of tools) expect(tool.inputSchema.additionalProperties, tool.name).toBe(false);
  });

  it("every tool refuses an unknown argument before any request, naming it and the valid ones", async () => {
    for (const tool of tools) {
      const { isError, text } = await call(tool.name, { ...validArgs(tool), langauge: "en" });
      expect(isError, tool.name).toBe(true);
      expect(text, tool.name).toContain(`Unknown argument for ${tool.name}: "langauge"`);
      const valid = Object.keys(tool.inputSchema.properties ?? {}).filter((key) => key !== "intent");
      for (const key of valid) expect(text, tool.name).toContain(key);
      if (!valid.length) expect(text).toContain("takes no arguments");
    }
    expect(request).not.toHaveBeenCalled();
    expect(log.read(FEEDBACK_FILE, 10)).toEqual([]);
  });

  it("every tool still accepts its valid arguments", async () => {
    for (const tool of tools) expect((await call(tool.name, validArgs(tool))).isError, tool.name).toBe(false);
    expect(request).toHaveBeenCalledTimes(18);
  });

  it("names every unknown argument, including names found on Object.prototype", async () => {
    const { isError, text } = await call("search_by_person", { q: "example", constructor: "a", limit: 5 });
    expect(isError).toBe(true);
    expect(text).toContain('Unknown arguments for search_by_person: "constructor", "limit"');
  });

  it(flag === "on" ? "intent never fails a call, whatever its value" : "intent is an unknown argument", async () => {
    for (const tool of tools) {
      for (const intent of ["example goal", "", 42, null, { a: 1 }, "x".repeat(5000)]) {
        const { isError } = await call(tool.name, { ...validArgs(tool), intent });
        expect(isError, `${tool.name} ${JSON.stringify(intent).slice(0, 20)}`).toBe(flag === "off");
      }
    }
  });
});
