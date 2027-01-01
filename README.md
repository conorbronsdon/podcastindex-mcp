<div align="center">

# Podcast Index MCP Server

Connect Claude to the Podcast Index API. Search podcasts, track appearances, monitor trends.

[![GitHub stars](https://img.shields.io/github/stars/conorbronsdon/podcastindex-mcp?style=social)](https://github.com/conorbronsdon/podcastindex-mcp/stargazers)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](LICENSE)
[![npm version](https://img.shields.io/npm/v/podcastindex-mcp?style=flat-square)](https://www.npmjs.com/package/podcastindex-mcp)
[![Podcast](https://img.shields.io/badge/Podcast-Chain_of_Thought-purple?style=flat-square)](https://chainofthought.show/?utm_source=github&utm_medium=referral&utm_campaign=repo-readme&utm_content=podcastindex-mcp)
[![X](https://img.shields.io/badge/X-@ConorBronsdon-black?style=flat-square&logo=x)](https://x.com/ConorBronsdon)

</div>

---

![Demo: search_by_person tool call and response](docs/demo.gif)

The results shown in the demo above are sample data, not real Podcast Index responses.

<a href="https://glama.ai/mcp/servers/conorbronsdon/podcastindex-mcp">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/conorbronsdon/podcastindex-mcp/badge" alt="podcastindex-mcp MCP server" />
</a>

## About

Built and maintained by [Conor Bronsdon](https://github.com/conorbronsdon) for the [Chain of Thought](https://chainofthought.show/?utm_source=github&utm_medium=referral&utm_campaign=repo-readme&utm_content=podcastindex-mcp) podcast production workflow, where it surfaces guest appearances and checks feed health during research. Conor hosts Chain of Thought, a show about AI infrastructure and how practitioners actually build with it. More tools for creators live in [ai-tools-for-creators](https://github.com/conorbronsdon/ai-tools-for-creators). Find Conor on X at [@ConorBronsdon](https://x.com/ConorBronsdon).

**Companion tools:**
- [Transistor MCP](https://mcp.transistor.fm): Transistor.fm's official MCP server. Episodes, publishing, and analytics.
- [substack-mcp](https://github.com/conorbronsdon/substack-mcp): read posts and manage Substack drafts
- [op3-mcp](https://github.com/conorbronsdon/op3-mcp): report downloads, listener geography, and apps from OP3
- [apple-podcasts-mcp](https://github.com/conorbronsdon/apple-podcasts-mcp): pull plays, followers, and per-episode listening from Apple Podcasts Connect
- [gsc-mcp](https://github.com/conorbronsdon/gsc-mcp): query search performance, keywords, and sitemaps in Google Search Console
- [podcast-benchmark](https://github.com/conorbronsdon/podcast-benchmark): benchmark a show against its peers using only public data

## Prerequisites

- Node.js 22.12+
- Free Podcast Index API credentials -- get them at [api.podcastindex.org](https://api.podcastindex.org/)

## Installation

The package is published on npm as [`podcastindex-mcp`](https://www.npmjs.com/package/podcastindex-mcp), so an MCP client can launch it with `npx` and no local checkout:

```json
{
  "mcpServers": {
    "podcastindex": {
      "command": "npx",
      "args": ["-y", "podcastindex-mcp"],
      "env": {
        "PODCASTINDEX_API_KEY": "your-api-key",
        "PODCASTINDEX_API_SECRET": "your-api-secret"
      }
    }
  }
}
```

Or build from source and point the client at `build/index.js`, as in the configs below:

```bash
git clone https://github.com/conorbronsdon/podcastindex-mcp.git
cd podcastindex-mcp
npm install
npm run build
```

## Configuration

### Claude Desktop

Add to your Claude Desktop config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "podcastindex": {
      "command": "node",
      "args": ["/path/to/podcastindex-mcp/build/index.js"],
      "env": {
        "PODCASTINDEX_API_KEY": "your-api-key",
        "PODCASTINDEX_API_SECRET": "your-api-secret"
      }
    }
  }
}
```

### Claude Code

Add to your project's `.mcp.json`:

```json
{
  "mcpServers": {
    "podcastindex": {
      "command": "node",
      "args": ["/path/to/podcastindex-mcp/build/index.js"],
      "env": {
        "PODCASTINDEX_API_KEY": "your-api-key",
        "PODCASTINDEX_API_SECRET": "your-api-secret"
      }
    }
  }
}
```

## Tools

All 18 Podcast Index tools are read-only: each declares the MCP [tool annotations](https://modelcontextprotocol.io/docs/concepts/tools#tool-annotations) `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `openWorldHint: true` (each call queries the external Podcast Index API), so clients know no call mutates anything and can skip write-consent prompts. The only exception is the opt-in `send_feedback` tool (see [Agent feedback](#agent-feedback-opt-in)), which writes to a local log and is annotated accordingly.

| Tool | Description |
|------|-------------|
| `search_by_person` | Search all indexed podcasts for episodes that mention a person in the person tags, title, description, feed owner, or feed author. A match is not always a host or guest appearance. |
| `search_by_term` | Search for podcasts whose title, author, or owner matches the search terms. Descriptions are not searched. |
| `search_by_title` | Search for podcasts by exact title, or by similar titles with `similar: true`. |
| `podcast_by_feed_url` | Look up a podcast by RSS feed URL. Returns feed ID, iTunes ID, categories, last update, and feed health. |
| `podcast_by_feed_id` | Look up a podcast by its Podcast Index feed ID. Returns full metadata. |
| `podcast_by_itunes_id` | Look up a podcast by its Apple Podcasts (iTunes) ID. |
| `podcast_by_guid` | Look up a podcast by its `podcast:guid` tag value. |
| `trending_podcasts` | Get currently trending podcasts, with optional language and category filters. |
| `episodes_by_feed_id` | Get episodes for a specific podcast by feed ID. |
| `episode_by_id` | Look up a single episode by its Podcast Index episode ID. |
| `episodes_live` | Get episodes that are currently live (actively streaming). |
| `recent_episodes` | Get the most recently published episodes across the entire index. |
| `recent_feeds` | Get the most recently updated podcast feeds across the index. |
| `recent_new_feeds` | Get podcast feeds newly added to the index (the past 24 hours by default), newest first. |
| `value_by_feed_id` | Get value4value (lightning payment) info for a podcast by feed ID. |
| `value_by_feed_url` | Get value4value (lightning payment) info for a podcast by feed URL. |
| `categories_list` | Get the full list of Podcast Index categories and their IDs. |
| `stats_current` | Get current aggregate statistics for the Podcast Index. |

### Response size

List tools that take `max` return 10 results unless you pass it (`recent_feeds` and `recent_new_feeds` return 40). `categories_list` takes no arguments and returns the full list. Responses are compact JSON. When a list response is over 60,000 characters, the server cuts its descriptions to the longest limit that fits, from 4,000 down to 250 characters, and adds a second text block that says so. It never removes entries, so a call with `max` near 100 can still go over that size. Single-podcast and single-episode lookups are never cut.

### Typed errors

API failures are mapped to a typed error hierarchy (`PodcastIndexError` base, with `AuthenticationError`, `RateLimitError`, `ValidationError`, `NotFoundError`, and `ServerError` subclasses keyed off HTTP status) in `src/errors.ts`. Every API failure (including network errors with no HTTP status, and requests that get no response within 30 seconds) comes back as a tool result with `isError: true`. The typed hierarchy makes the message specific to what went wrong (bad credentials vs. rate limiting vs. a malformed request, etc.) instead of a single generic "API error" string.

Arguments are checked against the field types and bounds in each tool's `inputSchema` before any API call (which sets `additionalProperties: false`): unknown arguments are refused with an error that names them and lists the valid ones, required fields must be present, `max` must be an integer from 1 to 100, and `id`, `since` and `before` must be integers. A call that fails this check (for example a missing `q`, a string `id` or `max: 500`) comes back as a tool result with `isError: true` and a message listing the expected arguments, so the model can correct the call.

Two failures come back as JSON-RPC errors (`McpError`), not as `isError` tool results:

| Condition | JSON-RPC error code |
|-----------|---------------------|
| `PODCASTINDEX_API_KEY` or `PODCASTINDEX_API_SECRET` not set | `-32600` (InvalidRequest) |
| Unknown tool name | `-32601` (MethodNotFound) |

The server starts without credentials so clients can list its tools. Tool calls fail with the `-32600` error until both variables are set.

### Agent feedback (opt-in)

Set `PODCASTINDEX_AGENT_FEEDBACK=1` to let agents report problems with this server. It adds a `send_feedback` tool and an optional `intent` field on every tool except `send_feedback`, and logs each of those calls' tool name, intent, outcome and duration (never arguments or results) to files in `~/.podcastindex-mcp/feedback/`. The files are owner-only (0700 folder, 0600 files) on macOS and Linux; on Windows they inherit the folder's access rules. `send_feedback` writes only its report to the feedback file and gets no call-log line, and calls to unknown tool names are not logged. Nothing leaves your machine. Agents are asked to use placeholders, but an `intent` or report can still contain user content, so review the files before sharing them. It is off by default, and with it off the 18-tool catalog is unchanged. See [docs/agent-feedback.md](docs/agent-feedback.md).

## Example Prompts

Once configured, you can ask Claude things like:

- "Search Podcast Index for all episodes featuring Satya Nadella as a guest"
- "What are the trending technology podcasts right now?"
- "Look up the feed health for https://feeds.transistor.fm/chain-of-thought and list the last 5 episodes"

## Development

Build the project:

```bash
npm run build
```

Watch for changes during development:

```bash
npm run watch
```

### Adding a new tool

1. Add the API method to `src/api-client.ts`
2. Add type guard and argument types to `src/types.ts`
3. Add the tool definition and handler to `src/tool-handlers.ts`
4. Rebuild with `npm run build`

## Contributing

Issues and pull requests are welcome. If there is a Podcast Index endpoint you want exposed as a tool, open an issue describing the use case, or follow the steps above and open a PR. Bug reports should include the tool name and the arguments you passed.

## Acknowledgments

This server exists because of the free, open [Podcast Index](https://podcastindex.org/) API and its [documentation](https://podcastindex-org.github.io/docs-api/) — all tools here are thin wrappers over that API.

The expanded endpoint coverage and typed-error design in this release were inspired by Craig Lawton's [podcastindex-mcp-server](https://github.com/cclawton/podcastindex-mcp-server), an earlier MCP server for the same API. No code from that project was used here; this server's implementation, tool schemas, and error-handling code were written independently against the official API docs.

---

## Disclaimer

*This is an independent personal project, not affiliated with, sponsored by, or endorsed by any company. All views expressed are my own.*

## More from me

- [avoid-ai-writing](https://github.com/conorbronsdon/avoid-ai-writing): a skill that audits and rewrites text to remove AI writing patterns.
- [What I'm building](https://conorbronsdon.com/builds/?utm_source=github&utm_medium=referral&utm_campaign=repo-readme&utm_content=podcastindex-mcp): agent skills, MCP servers and creator tools.
- [Chain of Thought](https://chainofthought.show/?utm_source=github&utm_medium=referral&utm_campaign=repo-readme&utm_content=podcastindex-mcp): conversations with the people shipping AI systems.

## License

MIT
