import {
  DATA_PART,
  type DeepResearchToolResult,
  type ReadPageToolResult,
  type ResearchProgress,
  TOOL,
  type WebSearchToolResult,
} from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { readContext } from "../agent/context";
import { registerToolset } from "../agent/toolsets";
import { services } from "../services";
import { deepResearch } from "./deep-research";
import { webOverride } from "./override";
import { readPage } from "./read-page";
import { pickProvider, webSearch } from "./search";

const webSearchTool = createTool({
  id: TOOL.webSearch,
  description:
    "Search the web. Returns titles, links and snippets. Use it for current events, facts you're unsure of, prices, opening hours and anything after your training.",
  inputSchema: z.object({
    query: z.string().min(2).describe("A search engine query"),
    count: z.number().int().min(1).max(15).optional().describe("How many results (default 8)"),
  }),
  execute: async ({ query, count }, { abortSignal }): Promise<WebSearchToolResult> => {
    const { config } = services();
    try {
      const fake = webOverride().search;
      const results = await (fake ?? webSearch)(config, query, {
        count: count ?? 8,
        signal: abortSignal,
      });
      // A stand-in search (tests, fake mode) searched no real engine, so it names none.
      const provider = fake ? undefined : pickProvider(config).id;
      return {
        query,
        provider,
        ...(provider === "wikipedia"
          ? {
              note: "No web search engine is set up, so only Wikipedia was searched. If that isn't enough, say so and mention that the owner can add SearXNG, Brave or Tavily in Alfred's settings.",
            }
          : {}),
        results: results.map((r, i) => ({ n: i + 1, ...r })),
        sources: results.map((r) => ({ url: r.url, title: r.title })),
      };
    } catch (error) {
      return {
        query,
        error: error instanceof Error ? error.message : String(error),
        results: [],
        sources: [],
      };
    }
  },
});

const readPageTool = createTool({
  id: TOOL.readPage,
  description:
    "Read a web page (or an online PDF) and get its main text as Markdown. Use it to check details beyond a search snippet, or when the owner gives a link. For a YouTube link it gives the title and description.",
  inputSchema: z.object({
    url: z.string().describe("The full http(s) address"),
    maxChars: z.number().int().min(1000).max(40_000).optional(),
  }),
  execute: async ({ url, maxChars }, { abortSignal }): Promise<ReadPageToolResult> => {
    try {
      const read = webOverride().read ?? readPage;
      const page = await read(url, { maxChars: maxChars ?? 12_000, signal: abortSignal });
      return { ...page, sources: [{ url: page.url, title: page.title }] };
    } catch (error) {
      return { url, error: error instanceof Error ? error.message : String(error), sources: [] };
    }
  },
});

const deepResearchTool = createTool({
  id: TOOL.deepResearch,
  description:
    "Research a question in depth: plans several searches, reads the best pages and returns notes with numbered sources. Use it for questions that need several sources, comparisons or a report. Depth 1 is quick, 3 is thorough.",
  inputSchema: z.object({
    question: z.string().min(5).describe("The full question, with any context the owner gave"),
    depth: z
      .union([z.literal(1), z.literal(2), z.literal(3)])
      .optional()
      .describe("1 quick, 2 normal, 3 thorough"),
  }),
  execute: async (
    { question, depth },
    { requestContext, abortSignal, writer, agent },
  ): Promise<DeepResearchToolResult> => {
    const ctx = readContext(requestContext);
    const id = agent?.toolCallId ?? `research-${Date.now()}`;
    const progress = (data: ResearchProgress) =>
      writer?.custom({ type: `data-${DATA_PART.researchProgress}`, id, data } as never);
    try {
      const notes = await deepResearch(
        { question, depth: depth ?? 2 },
        {
          config: services().config,
          modelId: ctx.modelId,
          model: ctx.model,
          signal: abortSignal,
          progress,
          now: ctx.now,
          ...webOverride(),
        },
      );
      await progress({
        stage: "done",
        message: `Read ${notes.sources.length} sources`,
        queries: notes.queries,
        sources: notes.sources.map(({ url, title }) => ({ url, title })),
        done: notes.sources.length,
        total: notes.sources.length,
      });
      return { ...notes, sources: notes.sources };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await progress({ stage: "done", message: `Research stopped: ${message}` });
      return { question, error: message, sources: [] };
    }
  },
});

registerToolset({
  id: "web",
  describe: () =>
    "web_search / read_page / deep_research: look things up online. web_search for quick facts, read_page to read a link, deep_research for questions that need several sources.",
  tools: () => ({
    [TOOL.webSearch]: webSearchTool,
    [TOOL.readPage]: readPageTool,
    [TOOL.deepResearch]: deepResearchTool,
  }),
});
