import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { ToolHandlers, TOOLS } from "./tool-handlers.js";

export type ToolDefinition = (typeof TOOLS)[number];

/**
 * Opt-in hook (see ./agent-feedback.ts). Given the tool catalog once, it returns the catalog to
 * advertise and a wrapper for every tools/call. Only the stdio entry point passes one, behind
 * PODCASTINDEX_AGENT_FEEDBACK=1, so this module never imports the file-writing code.
 */
export type AgentFeedback = (tools: readonly ToolDefinition[]) => {
  tools: Tool[];
  callTool(
    name: string,
    args: Record<string, unknown>,
    run: (args: Record<string, unknown>) => Promise<CallToolResult>
  ): Promise<CallToolResult>;
};

export interface ServerOptions {
  agentFeedback?: AgentFeedback;
}

export function createServer(toolHandlers: ToolHandlers, options: ServerOptions = {}): Server {
  const server = new Server(
    {
      name: "podcastindex-mcp",
      version: "0.3.0",
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  const feedback = options.agentFeedback?.(TOOLS);

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: feedback ? feedback.tools : TOOLS,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const args = request.params.arguments ?? {};
    const run = (forward: Record<string, unknown>) => toolHandlers.handleToolCall(name, forward);
    return feedback ? feedback.callTool(name, args, run) : run(args);
  });

  return server;
}
