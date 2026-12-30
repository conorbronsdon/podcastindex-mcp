import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

/**
 * Target size, in characters, for the JSON of a list response. Metadata alone can exceed it at
 * `max: 100`; entries are never dropped, because the search endpoints have no paging and a dropped
 * entry could not be fetched.
 */
export const RESULT_CHAR_BUDGET = 60_000;

/** Description lengths to try, longest first, when a list response is over budget. */
const DESCRIPTION_LIMITS = [4000, 2000, 1000, 500, 250];

const LIST_KEYS = ["feeds", "items", "liveItems"];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function shorten(text: string, limit: number): string {
  // Do not leave half of a surrogate pair at the cut.
  return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

/** Copies `data` with every list entry's description cut to `limit`; null if none was longer. */
function shortenDescriptions(data: Record<string, unknown>, limit: number): Record<string, unknown> | null {
  let changed = false;
  const copy = { ...data };
  for (const key of LIST_KEYS) {
    const list = data[key];
    if (!Array.isArray(list)) continue;
    copy[key] = list.map((entry) => {
      if (!isObject(entry) || typeof entry.description !== "string" || entry.description.length <= limit) return entry;
      changed = true;
      return { ...entry, description: shorten(entry.description, limit) };
    });
  }
  return changed ? copy : null;
}

/**
 * Builds the result for a successful API call: compact JSON in the first content block. When a list
 * response is over RESULT_CHAR_BUDGET, its descriptions are cut to the longest limit that fits and
 * a second block says so. Single-podcast and single-episode responses are never cut.
 */
export function toolResult(data: unknown): CallToolResult {
  const full = JSON.stringify(data) ?? "null";
  let text = full;
  let limit = 0;
  if (full.length > RESULT_CHAR_BUDGET && isObject(data)) {
    for (const candidate of DESCRIPTION_LIMITS) {
      const shortened = shortenDescriptions(data, candidate);
      if (!shortened) continue;
      text = JSON.stringify(shortened);
      limit = candidate;
      if (text.length <= RESULT_CHAR_BUDGET) break;
    }
  }
  const content: CallToolResult["content"] = [{ type: "text", text }];
  if (limit) {
    content.push({
      type: "text",
      text:
        `Note: descriptions longer than ${limit} characters were cut (ending in "…") to keep this response small. ` +
        "No entries were removed. For a full description, use a smaller max, or call episode_by_id with " +
        "fulltext: true for an episode or podcast_by_feed_id for a podcast.",
    });
  }
  return { content };
}
