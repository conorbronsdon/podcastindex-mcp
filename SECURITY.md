# Security

This server is read-only: it queries the Podcast Index API and changes nothing. The only thing it ever writes is the opt-in local log described below. The things worth protecting are your `PODCASTINDEX_API_KEY` and `PODCASTINDEX_API_SECRET`, which are read from the environment and never logged. The secret is used to compute the request authorization hash and is never sent as a plain value.

## Local logging (opt-in)

Off by default, the server writes nothing to disk. With `PODCASTINDEX_AGENT_FEEDBACK=1` it keeps two JSON Lines files in `~/.podcastindex-mcp/feedback/`: `send_feedback` reports, and a call log of tool name, optional `intent`, outcome and duration for every tool except `send_feedback`. `send_feedback` writes only its report and gets no call-log line; calls to unknown tool names are not logged. On macOS and Linux the folder is created 0700 and the files 0600 (owner-only); on Windows they inherit the folder's access rules. Arguments, results and credentials are never logged, and neither file is sent anywhere. Agents are asked to use placeholders, but a report or intent can still contain user content, so review the files before sharing them. See [docs/agent-feedback.md](docs/agent-feedback.md).

## Reporting a vulnerability

Use GitHub's private vulnerability reporting: open the **Security** tab on this repo and click **Report a vulnerability**. Do not open a public issue for security problems.

I aim to respond within a week. Credit goes to the reporter in the fix notes unless you prefer otherwise.
