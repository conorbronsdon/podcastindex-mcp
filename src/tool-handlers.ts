import { McpError, ErrorCode, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import axios from "axios";
import { PodcastIndexApiClient } from "./api-client.js";
import { PodcastIndexError, extractErrorDetail } from "./errors.js";
import { toolResult } from "./tool-result.js";
import {
  isSearchByPersonArgs,
  isSearchByTermArgs,
  isPodcastByFeedUrlArgs,
  isPodcastByFeedIdArgs,
  isTrendingPodcastsArgs,
  isEpisodesByFeedIdArgs,
  isRecentEpisodesArgs,
  isCategoriesListArgs,
  isSearchByTitleArgs,
  isEpisodeByIdArgs,
  isEpisodesLiveArgs,
  isPodcastByItunesIdArgs,
  isPodcastByGuidArgs,
  isValueByFeedIdArgs,
  isValueByFeedUrlArgs,
  isRecentFeedsArgs,
  isRecentNewFeedsArgs,
  isStatsCurrentArgs,
} from "./types.js";

/**
 * Every tool in this server is a read-only lookup against the Podcast Index
 * API — nothing mutates external state. Each TOOLS entry declares
 * `annotations: READ_ONLY` so MCP clients can reason about side effects
 * (and skip write-consent prompts); the completeness test in
 * __tests__/tool-handlers.test.ts enforces that every tool carries it.
 *
 * Every hint is spelled out rather than left to the spec defaults, because
 * the defaults are the unsafe values (destructiveHint and openWorldHint
 * default to true, idempotentHint to false):
 * - readOnlyHint: true    — no tool modifies anything
 * - destructiveHint: false — nothing is deleted or overwritten
 * - idempotentHint: true  — repeating a call has no additional effect
 * - openWorldHint: true   — every call reaches the external Podcast Index API
 *
 * If a write tool is ever added, switch to per-tool classification (see
 * gws-mcp-server's buildAnnotations pattern) instead of weakening this.
 */
const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

export const TOOLS = [
  {
    name: "search_by_person",
    description:
      "Search all indexed podcasts for episodes that mention a person. Matches the name in person tags, episode title, episode description, feed owner, and feed author, so a result can be an episode that only talks about the person. Check the title and description before calling a result a host or guest appearance; if the name is not in the shortened description, get the rest from episode_by_id with fulltext: true.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        q: {
          type: "string",
          description: 'Person name to search for (e.g. "Conor Bronsdon")',
        },
        max: {
          type: "integer",
          description: "Maximum results to return (default 10)",
          minimum: 1,
          maximum: 100,
        },
        fulltext: {
          type: "boolean",
          description: "Return full descriptions; without it the API cuts them to 100 words (default false)",
        },
      },
      required: ["q"],
    },
  },
  {
    name: "search_by_term",
    description:
      "Search for podcasts whose title, author, or owner matches the search terms. Does not search podcast or episode descriptions, so a topic search only finds shows with that word in their title, author, or owner.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        q: {
          type: "string",
          description: "Search term",
        },
        max: {
          type: "integer",
          description: "Maximum results to return (default 10)",
          minimum: 1,
          maximum: 100,
        },
        clean: {
          type: "boolean",
          description: "Exclude explicit content (default false)",
        },
        fulltext: {
          type: "boolean",
          description: "Return full descriptions; without it the API cuts them to 100 words (default false)",
        },
      },
      required: ["q"],
    },
  },
  {
    name: "podcast_by_feed_url",
    description:
      "Look up a podcast by its RSS feed URL. Returns feed ID, iTunes ID, categories, last update time, and feed health. Useful for checking if your podcast is properly indexed.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        url: {
          type: "string",
          description: "RSS feed URL",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "podcast_by_feed_id",
    description:
      "Look up a podcast by its Podcast Index feed ID. Returns full metadata including categories, language, and feed health.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        id: {
          type: "integer",
          description: "Podcast Index feed ID",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "trending_podcasts",
    description:
      "Get trending podcasts with optional filters for language and category. Useful for competitive intelligence and content planning.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        max: {
          type: "integer",
          description: "Maximum results (default 10)",
          minimum: 1,
          maximum: 100,
        },
        lang: {
          type: "string",
          description: 'Language code filter (e.g. "en")',
        },
        cat: {
          type: "string",
          description:
            'Category filter — name or ID (e.g. "Technology", "102")',
        },
        since: {
          type: "integer",
          description:
            "Only return podcasts trending since this Unix timestamp",
        },
      },
    },
  },
  {
    name: "episodes_by_feed_id",
    description:
      "Get episodes for a specific podcast by its Podcast Index feed ID. Use podcast_by_feed_url first to get the feed ID.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        id: {
          type: "integer",
          description: "Podcast Index feed ID",
        },
        max: {
          type: "integer",
          description: "Maximum episodes to return (default 10)",
          minimum: 1,
          maximum: 100,
        },
        since: {
          type: "integer",
          description: "Only return episodes published since this Unix timestamp",
        },
        fulltext: {
          type: "boolean",
          description: "Return full descriptions; without it the API cuts them to 100 words (default false)",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "recent_episodes",
    description:
      "Get the most recent episodes across the entire Podcast Index. Useful for seeing what is being published right now in the ecosystem.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        max: {
          type: "integer",
          description: "Maximum results (default 10)",
          minimum: 1,
          maximum: 100,
        },
        excludeString: {
          type: "string",
          description: "Exclude episodes containing this string in the title or URLs. Can return fewer than max results.",
        },
        before: {
          type: "integer",
          description: "Only return episodes before this episode ID",
        },
        fulltext: {
          type: "boolean",
          description: "Return full descriptions; without it the API cuts them to 100 words (default false)",
        },
      },
    },
  },
  {
    name: "categories_list",
    description: "Get the full list of Podcast Index categories and their IDs.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {},
    },
  },
  {
    name: "search_by_title",
    description:
      "Search for podcasts by exact title (case-insensitive). By default the whole title must match: \"everything everywhere daily\" finds Everything Everywhere Daily, \"everything everywhere\" does not. If you have only part of the title, or get no results, set similar: true or use search_by_term before concluding that a podcast is not indexed.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        q: {
          type: "string",
          description: 'Full podcast title to search for (e.g. "Chain of Thought")',
        },
        similar: {
          type: "boolean",
          description: "Also return podcasts with similar titles, not only exact matches (default false)",
        },
        max: {
          type: "integer",
          description: "Maximum results to return (default 10)",
          minimum: 1,
          maximum: 100,
        },
        clean: {
          type: "boolean",
          description: "Exclude explicit content (default false)",
        },
        fulltext: {
          type: "boolean",
          description: "Return full descriptions; without it the API cuts them to 100 words (default false)",
        },
      },
      required: ["q"],
    },
  },
  {
    name: "episode_by_id",
    description:
      "Look up a single episode by its Podcast Index episode ID. Returns full episode metadata including enclosure URL, duration, and transcript links where available.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        id: {
          type: "integer",
          description: "Podcast Index episode ID",
        },
        fulltext: {
          type: "boolean",
          description: "Return full descriptions; without it the API cuts them to 100 words (default false)",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "episodes_live",
    description:
      "Get episodes that are currently live (actively streaming right now) across the Podcast Index. Useful for finding live shows in progress.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        max: {
          type: "integer",
          description: "Maximum results to return (default 10)",
          minimum: 1,
          maximum: 100,
        },
      },
    },
  },
  {
    name: "podcast_by_itunes_id",
    description:
      "Look up a podcast by its Apple Podcasts (iTunes) ID. Returns full Podcast Index feed metadata.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        id: {
          type: "integer",
          description: "Apple Podcasts (iTunes) feed ID",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "podcast_by_guid",
    description:
      "Look up a podcast by its podcast:guid tag value — the globally unique identifier defined in the Podcast Namespace spec. Use this when you have the GUID rather than a feed URL or ID.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        guid: {
          type: "string",
          description: "The podcast:guid value from the feed",
        },
      },
      required: ["guid"],
    },
  },
  {
    name: "value_by_feed_id",
    description:
      "Get the value4value (lightning payment / streaming sats) information for a podcast by its Podcast Index feed ID, if the feed publishes a podcast:value block.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        id: {
          type: "integer",
          description: "Podcast Index feed ID",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "value_by_feed_url",
    description:
      "Get the value4value (lightning payment / streaming sats) information for a podcast by its RSS feed URL, if the feed publishes a podcast:value block.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        url: {
          type: "string",
          description: "RSS feed URL",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "recent_feeds",
    description:
      "Get the most recently updated podcast feeds across the entire Podcast Index, with optional language and category filters. Useful for spotting fresh activity in the ecosystem.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        max: {
          type: "integer",
          description: "Maximum results to return (default 40)",
          minimum: 1,
          maximum: 100,
        },
        since: {
          type: "integer",
          description: "Only return feeds updated since this Unix timestamp",
        },
        lang: {
          type: "string",
          description: 'Language code filter (e.g. "en")',
        },
        cat: {
          type: "string",
          description: "Only include feeds with these categories (comma-separated names or IDs)",
        },
        notcat: {
          type: "string",
          description: "Exclude feeds with these categories (comma-separated names or IDs)",
        },
      },
    },
  },
  {
    name: "recent_new_feeds",
    description:
      "Get podcast feeds newly added to the Podcast Index. By default covers the past 24 hours, newest first. Useful for discovering brand-new shows before they show up in other searches.",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {
        max: {
          type: "integer",
          description: "Maximum results to return (default 40)",
          minimum: 1,
          maximum: 100,
        },
        since: {
          type: "integer",
          description: "Only return feeds added since this Unix timestamp",
        },
        feedid: {
          type: "string",
          description: "Podcast Index feed ID to start from. Takes precedence over since — if both are set, since is ignored.",
        },
        desc: {
          type: "boolean",
          description: "Return feeds in descending order (default false, only applies with feedid)",
        },
      },
    },
  },
  {
    name: "stats_current",
    description:
      "Get current aggregate statistics for the entire Podcast Index (total feeds, episodes, and related counts).",
    annotations: READ_ONLY,
    inputSchema: {
      type: "object" as const,
      additionalProperties: false as const,
      properties: {},
    },
  },
];

export const MISSING_CREDENTIALS_MESSAGE =
  "PODCASTINDEX_API_KEY and PODCASTINDEX_API_SECRET environment variables are required. " +
  "Get free API credentials at https://api.podcastindex.org/, set both variables, and restart the server.";

type PropertySchema = { type: string; minimum?: number; maximum?: number };

function describeArguments(tool: (typeof TOOLS)[number]): string {
  const required: readonly string[] = ("required" in tool.inputSchema ? tool.inputSchema.required : undefined) ?? [];
  const fields = Object.entries(tool.inputSchema.properties as Record<string, PropertySchema>).map(
    ([key, prop]) => {
      const range = prop.minimum !== undefined && prop.maximum !== undefined ? ` ${prop.minimum}-${prop.maximum}` : "";
      return `${key}: ${prop.type}${range}${required.includes(key) ? " (required)" : ""}`;
    }
  );
  return fields.length ? `{ ${fields.join(", ")} }` : "{}";
}

/**
 * Argument-validation failures are tool execution errors (MCP 2025-11-25), so
 * the model sees the message and can correct its call. Missing credentials and
 * unknown tools stay JSON-RPC errors.
 */
function invalidArguments(name: string): CallToolResult {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) {
    throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
  }
  return {
    content: [
      { type: "text" as const, text: `Invalid arguments for ${name}: expected ${describeArguments(tool)}` },
    ],
    isError: true,
  };
}

/**
 * Refuses arguments the tool does not advertise. Dropping them silently would let a mistyped filter
 * return unfiltered results that look filtered. The agent-feedback wrapper removes `intent` before
 * this runs. Unknown tool names fall through to the dispatcher's MethodNotFound error.
 */
function unknownArguments(name: string, args: unknown): CallToolResult | null {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool || typeof args !== "object" || args === null || Array.isArray(args)) return null;
  const unknown = Object.keys(args).filter((key) => !Object.hasOwn(tool.inputSchema.properties, key));
  if (!unknown.length) return null;
  const names = unknown.map((key) => JSON.stringify(key)).join(", ");
  const valid = Object.keys(tool.inputSchema.properties).length
    ? `Valid arguments: ${describeArguments(tool)}`
    : "This tool takes no arguments.";
  return {
    content: [
      { type: "text" as const, text: `Unknown argument${unknown.length > 1 ? "s" : ""} for ${name}: ${names}. ${valid}` },
    ],
    isError: true,
  };
}

export class ToolHandlers {
  private apiClient: PodcastIndexApiClient;
  private hasCredentials: boolean;

  constructor(apiClient: PodcastIndexApiClient, hasCredentials = true) {
    this.apiClient = apiClient;
    this.hasCredentials = hasCredentials;
  }

  async handleToolCall(name: string, args: unknown): Promise<CallToolResult> {
    if (!this.hasCredentials) {
      throw new McpError(ErrorCode.InvalidRequest, MISSING_CREDENTIALS_MESSAGE);
    }
    const refused = unknownArguments(name, args);
    if (refused) return refused;
    try {
      switch (name) {
        case "search_by_person": {
          if (!isSearchByPersonArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.searchByPerson(args);
          return toolResult(data);
        }

        case "search_by_term": {
          if (!isSearchByTermArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.searchByTerm(args);
          return toolResult(data);
        }

        case "podcast_by_feed_url": {
          if (!isPodcastByFeedUrlArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.podcastByFeedUrl(args);
          return toolResult(data);
        }

        case "podcast_by_feed_id": {
          if (!isPodcastByFeedIdArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.podcastByFeedId(args);
          return toolResult(data);
        }

        case "trending_podcasts": {
          if (!isTrendingPodcastsArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.trendingPodcasts(args);
          return toolResult(data);
        }

        case "episodes_by_feed_id": {
          if (!isEpisodesByFeedIdArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.episodesByFeedId(args);
          return toolResult(data);
        }

        case "recent_episodes": {
          if (!isRecentEpisodesArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.recentEpisodes(args);
          return toolResult(data);
        }

        case "categories_list": {
          if (!isCategoriesListArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.categoriesList();
          return toolResult(data);
        }

        case "search_by_title": {
          if (!isSearchByTitleArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.searchByTitle(args);
          return toolResult(data);
        }

        case "episode_by_id": {
          if (!isEpisodeByIdArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.episodeById(args);
          return toolResult(data);
        }

        case "episodes_live": {
          if (!isEpisodesLiveArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.episodesLive(args);
          return toolResult(data);
        }

        case "podcast_by_itunes_id": {
          if (!isPodcastByItunesIdArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.podcastByItunesId(args);
          return toolResult(data);
        }

        case "podcast_by_guid": {
          if (!isPodcastByGuidArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.podcastByGuid(args);
          return toolResult(data);
        }

        case "value_by_feed_id": {
          if (!isValueByFeedIdArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.valueByFeedId(args);
          return toolResult(data);
        }

        case "value_by_feed_url": {
          if (!isValueByFeedUrlArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.valueByFeedUrl(args);
          return toolResult(data);
        }

        case "recent_feeds": {
          if (!isRecentFeedsArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.recentFeeds(args);
          return toolResult(data);
        }

        case "recent_new_feeds": {
          if (!isRecentNewFeedsArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.recentNewFeeds(args);
          return toolResult(data);
        }

        case "stats_current": {
          if (!isStatsCurrentArgs(args)) {
            return invalidArguments(name);
          }
          const data = await this.apiClient.statsCurrent();
          return toolResult(data);
        }

        default:
          throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
      }
    } catch (error) {
      if (error instanceof McpError) throw error;
      // Typed errors (see ./errors.ts) are thrown by PodcastIndexApiClient
      // with a fully-formatted, status-specific message already baked in.
      if (error instanceof PodcastIndexError) {
        return {
          content: [{ type: "text" as const, text: error.message }],
          isError: true,
        };
      }
      // Fallback for a raw axios error that reaches this layer without
      // going through PodcastIndexApiClient's mapping (kept for backward
      // compatibility with the original isError response shape).
      if (axios.isAxiosError(error)) {
        const status = error.response?.status;
        const message = extractErrorDetail(error.response?.data, error.message);
        return {
          content: [{ type: "text" as const, text: `API error (${status}): ${message}` }],
          isError: true,
        };
      }
      throw error;
    }
  }
}
