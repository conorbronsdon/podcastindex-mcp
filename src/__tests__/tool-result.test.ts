import { describe, it, expect, vi } from "vitest";
import { ToolHandlers, TOOLS } from "../tool-handlers.js";
import type { PodcastIndexApiClient } from "../api-client.js";
import { RESULT_CHAR_BUDGET } from "../tool-result.js";

const episodes = (count: number, description: string) => ({
  status: "true",
  items: Array.from({ length: count }, (_, id) => ({ id, title: `Episode ${id}`, description })),
  count,
  description: "Found matching items.",
});

async function call(tool: string, method: keyof PodcastIndexApiClient, data: unknown, args: object) {
  const client = { [method]: vi.fn().mockResolvedValue(data) } as unknown as PodcastIndexApiClient;
  const result = await new ToolHandlers(client).handleToolCall(tool, args);
  const texts = result.content.map((block) => (block as { text: string }).text);
  return { texts, json: JSON.parse(texts[0]) };
}

describe("successful results", () => {
  it("returns a small response unchanged, as compact JSON in one block", async () => {
    const data = episodes(10, "short");
    const { texts } = await call("search_by_person", "searchByPerson", data, { q: "x" });
    expect(texts).toEqual([JSON.stringify(data)]);
  });

  it("shortens descriptions in an oversized list, keeps every entry, and says so", async () => {
    const { texts, json } = await call(
      "search_by_person", "searchByPerson", episodes(50, "a".repeat(9000)), { q: "x", fulltext: true, max: 50 }
    );
    expect(texts[0].length).toBeLessThanOrEqual(RESULT_CHAR_BUDGET);
    expect(json.items.map((item: { id: number }) => item.id)).toEqual(Array.from({ length: 50 }, (_, id) => id));
    // 1000 is the longest limit that fits 50 entries in the budget.
    expect(json.items[0].description).toBe("a".repeat(1000) + "…");
    expect(json.description).toBe("Found matching items.");
    expect(texts[1]).toContain("longer than 1000 characters were cut");
    expect(texts[1]).toContain("No entries were removed");
  });

  it("shortens feeds and liveItems as well as items", async () => {
    const long = "b".repeat(RESULT_CHAR_BUDGET);
    const { json } = await call(
      "episodes_by_feed_id", "episodesByFeedId",
      { feeds: [{ description: long }], items: [{ description: long }], liveItems: [{ description: long }] }, { id: 1 }
    );
    for (const key of ["feeds", "items", "liveItems"]) {
      expect(json[key][0].description, key).toBe("b".repeat(4000) + "…");
    }
  });

  it("does not split an emoji at the cut", async () => {
    const { json } = await call(
      "search_by_person", "searchByPerson", episodes(10, "a" + "😀".repeat(20_000)), { q: "x", fulltext: true }
    );
    expect(json.items[0].description).toBe("a" + "😀".repeat(1999) + "…");
  });

  it("adds no note when there was no description to shorten", async () => {
    const data = { feeds: Array.from({ length: 100 }, () => ({ url: "u".repeat(1000), description: "short" })) };
    const { texts } = await call("recent_feeds", "recentFeeds", data, {});
    expect(texts).toEqual([JSON.stringify(data)]);
  });

  it("never shortens a single episode", async () => {
    const data = { episode: { id: 1, description: "c".repeat(RESULT_CHAR_BUDGET * 2) } };
    const { texts } = await call("episode_by_id", "episodeById", data, { id: 1, fulltext: true });
    expect(texts).toEqual([JSON.stringify(data)]);
  });
});

describe("search_by_title similar", () => {
  it("is advertised, forwarded, and must be a boolean", async () => {
    const tool = TOOLS.find((t) => t.name === "search_by_title")!;
    expect(tool.inputSchema.properties).toHaveProperty("similar.type", "boolean");

    const searchByTitle = vi.fn().mockResolvedValue({ feeds: [] });
    const handlers = new ToolHandlers({ searchByTitle } as unknown as PodcastIndexApiClient);
    expect((await handlers.handleToolCall("search_by_title", { q: "x", similar: "yes" })).isError).toBe(true);
    expect(searchByTitle).not.toHaveBeenCalled();
    await handlers.handleToolCall("search_by_title", { q: "x", similar: true });
    expect(searchByTitle).toHaveBeenCalledWith({ q: "x", similar: true });
  });
});
