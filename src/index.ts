#!/usr/bin/env node

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { PodcastIndexApiClient } from "./api-client.js";
import { createServer, type AgentFeedback } from "./server.js";
import { ToolHandlers } from "./tool-handlers.js";

const API_KEY = process.env.PODCASTINDEX_API_KEY ?? "";
const API_SECRET = process.env.PODCASTINDEX_API_SECRET ?? "";

if (!API_KEY || !API_SECRET) {
  console.error(
    "Warning: PODCASTINDEX_API_KEY and/or PODCASTINDEX_API_SECRET are not set. " +
      "The server will start, but tool calls will fail until both are configured."
  );
  console.error(
    "Get free API credentials at https://api.podcastindex.org/. See README.md."
  );
}

async function main(): Promise<void> {
  const toolHandlers = new ToolHandlers(
    new PodcastIndexApiClient(API_KEY, API_SECRET),
    Boolean(API_KEY && API_SECRET)
  );
  let agentFeedback: AgentFeedback | undefined;
  if (process.env.PODCASTINDEX_AGENT_FEEDBACK === "1") {
    // Opt-in and stdio only; see docs/agent-feedback.md. Loaded only when enabled.
    const { agentFeedback: enable, FeedbackLog, feedbackDir } = await import("./agent-feedback.js");
    agentFeedback = enable(new FeedbackLog(feedbackDir()));
  }
  await createServer(toolHandlers, { agentFeedback }).connect(new StdioServerTransport());
}

main().catch(console.error);

process.on("SIGINT", () => {
  process.exit(0);
});
