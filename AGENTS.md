# podcastindex-mcp

The repository contract for every agent runtime. Codex and other runtimes read this file directly; Claude Code reads it through `CLAUDE.md`, which imports it.

MCP server for the Podcast Index API — search podcasts, track appearances, monitor trending, check feed health.

## Architecture
- `src/index.ts` — stdio bootstrap and env var validation
- `src/server.ts` — `createServer()`: the MCP server and its `tools/list` / `tools/call` request handlers
- `src/api-client.ts` — HTTP client with HMAC SHA1 auth header generation; drops the auth headers on any cross-origin redirect
- `src/tool-handlers.ts` — 18 tool handlers with input validation and error handling
- `src/tool-result.ts` — `toolResult()`: compact JSON for every successful call; cuts descriptions (never entries) when a list response is over 60,000 characters, with a note in a second content block
- `src/agent-feedback.ts` — opt-in agent feedback (`PODCASTINDEX_AGENT_FEEDBACK=1`, stdio): adds `intent` to every advertised schema except `send_feedback`'s (on copies of `TOOLS`), strips it before dispatch, logs calls to known tools (not `send_feedback`, not unknown names) and `send_feedback` reports to JSONL (owner-only on macOS/Linux) under `~/.podcastindex-mcp/feedback/`. Only `index.ts` imports it, dynamically; see `docs/agent-feedback.md`
- `src/types.ts` — TypeScript interfaces and type guard functions for all tool args; each guard enforces what its `inputSchema` advertises (`max` 1–100, integer `id`/`since`/`before`)
- `src/__tests__/` — Vitest tests for types, API client, and tool handlers

## Key constraints
- `PODCASTINDEX_API_KEY` and `PODCASTINDEX_API_SECRET` env vars are needed for tool calls, but the server starts without them (lazy auth): warns on stderr, answers `tools/list`, and fails each `tools/call` with a clear McpError until both are set
- Tests must mock HTTP — never hit the real Podcast Index API (loopback test servers are fine)
- Every `inputSchema` sets `additionalProperties: false`, and `handleToolCall` refuses unknown arguments before any request. The feedback wrapper strips `intent` first, so it never fails a call
- Argument-validation failures return an `isError: true` tool result (MCP 2025-11-25), not a JSON-RPC `-32602` error. Missing credentials (`-32600`) and unknown tools (`-32601`) stay `McpError`s
- Uses MCP SDK 1.x and axios for HTTP; all 18 tools are read-only and declare `annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }` (enforced by a completeness test that pins the exact object)
- CI blocks on `npm audit --omit=dev --audit-level=high` — keep production dependencies free of high-severity advisories. A second, report-only step runs the full audit (`npm audit --audit-level=high`); any non-zero exit there, including an npm failure, becomes a warning annotation on the run without failing the job

## Development
```bash
npm ci
npm run lint    # tsc --noEmit (type-check)
npm run build   # tsc (outputs to build/)
npm test        # vitest run
```

## Testing
10 test suites:
- `types.test.ts` — Type guard validation (valid/invalid inputs for all 18 arg types)
- `api-client.test.ts` — API endpoints, param forwarding, auth header generation (mocked axios)
- `tool-handlers.test.ts` — Tool dispatch, error handling, TOOLS registry integrity
- `tool-result.test.ts` — compact output, description shortening on large lists, single lookups left whole
- `unknown-arguments.test.ts` — every registered tool refuses unknown arguments, with agent feedback on and off
- `errors.test.ts` — HTTP status to typed error mapping (`src/errors.ts`)
- `engines.test.ts` — `engines`, the lockfile root and the README Node prerequisite start at the oldest CI matrix leg
- `redirect.test.ts` — real axios against two loopback servers: auth headers dropped on a cross-origin redirect, kept on a same-origin one
- `workflow-pins.test.ts` — `.github/` actions pinned to commit SHAs, workflow permissions, Dependabot coverage
- `agent-feedback.test.ts` — opt-in feedback: flag-off catalog unchanged, `intent` on every tool except `send_feedback` and never seen by a handler, lenient intent values, owner-only log, `send_feedback` validation

## Agent workflow
- Always work on a branch. Never push directly to main.
- Create PRs targeting main. CI must pass (lint + build + test on Node 22.12, 24, and 26).
- Keep changes focused — one feature or fix per PR.
- Run `npm test` locally before pushing.
