import { appendFileSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { AgentFeedback, ToolDefinition } from "./server.js";

/** Opt-in, stdio only: PODCASTINDEX_AGENT_FEEDBACK=1. Nothing here touches the network. */
export const feedbackDir = () => join(homedir(), ".podcastindex-mcp", "feedback");

const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const FEEDBACK_FILE = "feedback.jsonl";
export const CALLS_FILE = "calls.jsonl";

// Deliberately lenient: the wrapper drops a non-string or blank intent and truncates a long one,
// so an intent can never fail the call it rides on.
export const INTENT_PROPERTY = {
  type: "string",
  description: "Optional. A short phrase (up to 200 characters) naming the high-level goal of this call, not the user's words, names or content. Stored only in this server's local log; it never changes what the tool does.",
} as const;
const cleanIntent = (value: unknown) => typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : undefined;

const CATEGORIES = ["tool_error", "missing_capability", "confusing_output", "documentation", "other"] as const;
const SEVERITIES = ["blocked", "worked_around", "friction"] as const;
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_MESSAGE = 2000;

export const SEND_FEEDBACK_TOOL: Tool = {
  name: "send_feedback",
  description: "Report a problem with this Podcast Index MCP server: a tool error, a missing capability, or confusing output or documentation. Call once per distinct problem, only when one occurred; if this call fails, do not retry unless the error asks you to. Saved to a local file on this computer for the server's operator; nothing is sent to Podcast Index or anywhere else. Use placeholders instead of user content.",
  inputSchema: {
    type: "object",
    properties: {
      message: {
        type: "string",
        minLength: 1,
        maxLength: MAX_MESSAGE,
        description: "What you expected, what happened, and any workaround. Use placeholders such as <podcast>, <person> or <episode> instead of user content, names, IDs or search terms.",
      },
      tool_name: { type: "string", pattern: TOOL_NAME.source, description: "The tool the report is about, if any." },
      category: { type: "string", enum: [...CATEGORIES], default: "other" },
      severity: { type: "string", enum: [...SEVERITIES], default: "friction" },
    },
    required: ["message"],
    additionalProperties: false,
  },
  outputSchema: {
    type: "object",
    properties: { recorded: { type: "boolean" } },
    required: ["recorded"],
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

/** Owner-only JSONL files under one private directory, each capped in size. */
export class FeedbackLog {
  constructor(readonly dir: string) {}

  private file(name: string, create: boolean): string | null {
    if (create) mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (!existsSync(this.dir)) return null;
    const dir = lstatSync(this.dir);
    if (!dir.isDirectory() || (process.platform !== "win32" && (dir.mode & 0o077))) throw new Error("Private directory required");
    const path = join(this.dir, name);
    if (!existsSync(path)) {
      if (!create) return null;
      closeSync(openSync(path, "wx", 0o600));
    }
    const file = lstatSync(path);
    if (!file.isFile() || (process.platform !== "win32" && (file.mode & 0o077))) throw new Error("Private file required");
    return path;
  }

  /** Returns false when the file is full; the caller decides whether that is an error. */
  append(name: string, record: object): boolean {
    const path = this.file(name, true)!;
    const line = JSON.stringify({ ts: new Date().toISOString(), ...record }) + "\n";
    if (lstatSync(path).size + Buffer.byteLength(line) > MAX_FILE_BYTES) return false;
    appendFileSync(path, line, { mode: 0o600 });
    return true;
  }

  read(name: string, limit: number): object[] {
    const path = this.file(name, false);
    if (!path) return [];
    // Skip a truncated or interleaved line instead of hiding every good record.
    return readFileSync(path, "utf8").split("\n").filter(Boolean).flatMap(line => {
      try { return [JSON.parse(line)]; } catch { return []; }
    }).slice(-limit);
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type FeedbackRecord = { message: string; tool_name?: string; category: string; severity: string };

/** Hand-written equivalent of the reference's zod schema; builds the record from known fields only. */
function parseFeedback(args: Record<string, unknown>): FeedbackRecord | string {
  const { message, tool_name, category = "other", severity = "friction" } = args;
  if (typeof message !== "string") return "message must be a string";
  const trimmed = message.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_MESSAGE) return `message must be 1-${MAX_MESSAGE} characters`;
  if (tool_name !== undefined && (typeof tool_name !== "string" || !TOOL_NAME.test(tool_name))) return "tool_name must be a snake_case tool name";
  if (typeof category !== "string" || !(CATEGORIES as readonly string[]).includes(category)) return `category must be one of ${CATEGORIES.join(", ")}`;
  if (typeof severity !== "string" || !(SEVERITIES as readonly string[]).includes(severity)) return `severity must be one of ${SEVERITIES.join(", ")}`;
  return { message: trimmed, ...(tool_name !== undefined ? { tool_name: tool_name as string } : {}), category, severity };
}

function sendFeedback(log: FeedbackLog, args: Record<string, unknown>): CallToolResult {
  const valid = Object.keys(SEND_FEEDBACK_TOOL.inputSchema.properties ?? {});
  // `intent` is not advertised here, but every other tool takes it, so drop it instead of failing.
  const unknown = Object.keys(args).filter(key => key !== "intent" && !valid.includes(key));
  if (unknown.length) {
    const names = unknown.map(key => JSON.stringify(key)).join(", ");
    return { isError: true, structuredContent: { recorded: false }, content: [{ type: "text", text: `Unknown argument${unknown.length > 1 ? "s" : ""} for send_feedback: ${names}. Valid arguments: ${valid.join(", ")}. Nothing was recorded; send the report again without the unknown one.` }] };
  }
  const parsed = parseFeedback(args);
  if (typeof parsed === "string") {
    return { isError: true, structuredContent: { recorded: false }, content: [{ type: "text", text: `Invalid feedback: ${parsed}. Do not retry.` }] };
  }
  let recorded = false;
  try { recorded = log.append(FEEDBACK_FILE, parsed); } catch { recorded = false; }
  const data = { recorded };
  return recorded
    ? { structuredContent: data, content: [{ type: "text", text: "Feedback recorded locally. Thank you." }] }
    : { isError: true, structuredContent: data, content: [{ type: "text", text: "Feedback could not be recorded (local log unavailable or full). Do not retry." }] };
}

/**
 * Pass as `createServer(handlers, { agentFeedback })` from the stdio entry point. Every tool's
 * advertised inputSchema gains an optional `intent` (on copies: TOOLS itself is never mutated), and
 * `intent` is stripped from every call's arguments before the handler runs, so it never reaches a
 * type guard or a Podcast Index request. Each call to a known tool appends tool, intent, outcome and
 * duration to calls.jsonl: never arguments or results. Adds send_feedback, handled here so it works
 * without API credentials.
 */
export function agentFeedback(log: FeedbackLog): AgentFeedback {
  return (definitions: readonly ToolDefinition[]) => {
    const known = new Set(definitions.map(tool => tool.name));
    const tools = [
      ...definitions.map(tool => ({
        ...tool,
        inputSchema: { ...tool.inputSchema, properties: { ...(tool.inputSchema.properties ?? {}), intent: { ...INTENT_PROPERTY } } },
      })),
      SEND_FEEDBACK_TOOL,
    ] as Tool[];

    const callTool = async (name: string, args: Record<string, unknown>, run: (args: Record<string, unknown>) => Promise<CallToolResult>) => {
      if (name === SEND_FEEDBACK_TOOL.name) return sendFeedback(log, args);
      let intent: string | undefined;
      let forward = args;
      if (isPlainObject(args) && "intent" in args) {
        // `intent` is reserved while this is on: strip it whatever the tool, so a handler never sees it.
        const { intent: given, ...clean } = args;
        intent = cleanIntent(given);
        forward = clean;
      }
      if (!known.has(name)) return run(forward); // Never write a client-supplied unknown name to disk.
      const started = Date.now();
      let outcome = "error";
      try {
        const result = await run(forward);
        outcome = result?.isError ? "tool_error" : "ok";
        return result;
      } finally {
        try { log.append(CALLS_FILE, { tool: name, ...(intent ? { intent } : {}), outcome, ms: Date.now() - started }); }
        catch { /* Logging never changes a tool's result. */ }
      }
    };

    return { tools, callTool };
  };
}
