import type { ModelInfo, ResearchProgress, ResearchSource } from "@alfred/shared";
import { generateText } from "ai";
import type { Config } from "../config";
import { createChatModel } from "../models/registry";
import { readPage } from "./read-page";
import { canonicalUrl, webSearch } from "./search";
import type { SearchResult } from "./types";

export type Depth = 1 | 2 | 3;

const PLAN: Record<Depth, { queries: number; pages: number; perQuery: number }> = {
  1: { queries: 3, pages: 4, perQuery: 6 },
  2: { queries: 5, pages: 7, perQuery: 8 },
  3: { queries: 8, pages: 12, perQuery: 8 },
};

export type { ResearchSource };

export type ResearchNotes = {
  question: string;
  queries: string[];
  sources: ResearchSource[];
  failed: { url: string; reason: string }[];
  note: string;
};

const STOPWORDS = new Set(
  "the a an and or of to in on for with what which who how why when where is are was were be been does do did can could should would about from that this these those it its into than then them they their there your you my our".split(
    " ",
  ),
);

export function keywords(text: string): string[] {
  return [
    ...new Set(
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, " ")
        .split(/\s+/)
        .filter((w) => w.length > 2 && !STOPWORDS.has(w)),
    ),
  ];
}

/** Picks the paragraphs that mention the question's words most, kept in their original order. */
export function selectExcerpt(content: string, question: string, budget: number): string {
  const words = keywords(question);
  const paragraphs = content
    .split(/\n{2,}/)
    .map((text, index) => ({ text: text.trim(), index }))
    .filter((p) => p.text.length > 40);
  if (!paragraphs.length) return content.slice(0, budget);
  const scored = paragraphs.map((p) => {
    const lower = p.text.toLowerCase();
    const hits = words.reduce((sum, w) => sum + (lower.includes(w) ? 1 : 0), 0);
    // Early paragraphs usually carry the gist, so they get a small head start.
    return { ...p, score: hits + (p.index < 3 ? 0.5 : 0) };
  });
  const chosen: typeof scored = [];
  let used = 0;
  for (const p of [...scored].sort((a, b) => b.score - a.score)) {
    const left = budget - used;
    // A sliver of a paragraph helps nobody; cut a long one only if a good part of it fits.
    if (left < Math.min(200, p.text.length)) continue;
    const text = p.text.length > left ? `${p.text.slice(0, left)}…` : p.text;
    chosen.push({ ...p, text });
    used += text.length + 2;
  }
  return chosen
    .sort((a, b) => a.index - b.index)
    .map((p) => p.text)
    .join("\n\n");
}

/** Reads a list of queries out of a model's reply, however it chose to format it. */
export function parseQueries(text: string, question: string, max: number): string[] {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, "");
  let queries: string[] = [];
  const json = /\[[\s\S]*?\]/.exec(cleaned)?.[0];
  if (json) {
    try {
      const parsed = JSON.parse(json);
      if (Array.isArray(parsed)) queries = parsed.filter((q): q is string => typeof q === "string");
    } catch {}
  }
  if (!queries.length) {
    queries = cleaned
      .split("\n")
      .map((line) =>
        line
          .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "")
          .replace(/^["']|["']$/g, "")
          .trim(),
      )
      .filter(
        (line) => line.length > 3 && line.length < 160 && !/^(here|sure|queries)/i.test(line),
      );
  }
  const all = [question, ...queries].map((q) => q.trim()).filter(Boolean);
  return [...new Map(all.map((q) => [q.toLowerCase(), q])).values()].slice(0, max);
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i]!);
      }
    }),
  );
  return results;
}

export async function deepResearch(
  input: { question: string; depth: Depth },
  deps: {
    config: Config;
    modelId: string;
    model?: ModelInfo;
    signal?: AbortSignal;
    progress?: (update: ResearchProgress) => void | Promise<void>;
    now?: Date;
    /** Seams for tests. */
    search?: typeof webSearch;
    read?: typeof readPage;
  },
): Promise<ResearchNotes> {
  const plan = PLAN[input.depth];
  const search = deps.search ?? webSearch;
  const fetchPage = deps.read ?? readPage;
  const report = async (update: ResearchProgress) => {
    await deps.progress?.(update);
  };

  await report({ stage: "planning", message: "Planning the searches" });
  let queries = [input.question];
  try {
    const { text } = await generateText({
      model: createChatModel(deps.modelId),
      system:
        "You plan web searches. Reply with only a JSON array of search queries, no other text.",
      prompt: `Today is ${(deps.now ?? new Date()).toISOString().slice(0, 10)}. Write ${plan.queries - 1} varied web search queries that together would answer this question well:\n\n${input.question}`,
      maxOutputTokens: 600,
      abortSignal: deps.signal,
      providerOptions: { ollama: { think: false } },
    });
    queries = parseQueries(text, input.question, plan.queries);
  } catch {
    queries = [input.question];
  }

  await report({
    stage: "searching",
    message: "Searching the web",
    queries,
    done: 0,
    total: queries.length,
  });
  const tally = new Map<string, { result: SearchResult; hits: number; best: number }>();
  let searched = 0;
  const searchErrors: string[] = [];
  await mapLimit(queries, 3, async (query) => {
    try {
      const results = await search(deps.config, query, {
        count: plan.perQuery,
        signal: deps.signal,
      });
      results.forEach((result, rank) => {
        const key = canonicalUrl(result.url);
        const entry = tally.get(key);
        if (entry) {
          entry.hits++;
          entry.best = Math.min(entry.best, rank);
        } else tally.set(key, { result, hits: 1, best: rank });
      });
    } catch (error) {
      searchErrors.push(error instanceof Error ? error.message : String(error));
    }
    searched++;
    await report({
      stage: "searching",
      message: `Searched for "${query}"`,
      queries,
      done: searched,
      total: queries.length,
    });
  });
  if (!tally.size) {
    throw new Error(searchErrors[0] ?? "The searches found nothing.");
  }

  // Pages found by several queries, and ranked high, come first.
  const ranked = [...tally.values()]
    .sort((a, b) => b.hits - a.hits || a.best - b.best)
    .map((entry) => entry.result);
  const candidates = ranked.slice(0, plan.pages + 3);
  const contextChars =
    Math.min(deps.config.ollamaNumCtx, deps.model?.contextLength ?? deps.config.ollamaNumCtx) * 3;
  const perSource = Math.max(600, Math.min(2200, Math.floor((contextChars * 0.45) / plan.pages)));

  const sources: ResearchSource[] = [];
  const failed: { url: string; reason: string }[] = [];
  let read = 0;
  await report({
    stage: "reading",
    message: "Reading the most useful pages",
    queries,
    sources: [],
    done: 0,
    total: Math.min(plan.pages, candidates.length),
  });
  await mapLimit(candidates, 3, async (candidate) => {
    if (sources.length >= plan.pages || deps.signal?.aborted) return;
    await report({
      stage: "reading",
      message: `Reading ${candidate.title}`,
      current: candidate.url,
      queries,
      sources: sources.map(({ url, title }) => ({ url, title })),
      done: read,
      total: Math.min(plan.pages, candidates.length),
    });
    try {
      const page = await fetchPage(candidate.url, { maxChars: 40_000, signal: deps.signal });
      if (sources.length >= plan.pages) return;
      const excerpt = selectExcerpt(page.content, input.question, perSource);
      if (excerpt.length < 120) throw new Error("There was almost no text on the page.");
      sources.push({
        n: sources.length + 1,
        title: page.title || candidate.title,
        url: page.url,
        excerpt,
      });
      read++;
    } catch (error) {
      failed.push({
        url: candidate.url,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    await report({
      stage: "reading",
      message: `Read ${read} of ${Math.min(plan.pages, candidates.length)} pages`,
      queries,
      sources: sources.map(({ url, title }) => ({ url, title })),
      done: read,
      total: Math.min(plan.pages, candidates.length),
    });
  });
  // Pages that couldn't be read still help a little through their search snippets.
  if (!sources.length) {
    for (const result of ranked.slice(0, plan.pages)) {
      sources.push({
        n: sources.length + 1,
        title: result.title,
        url: result.url,
        excerpt: result.snippet,
      });
    }
  }

  await report({
    stage: "writing",
    message: `Read ${sources.length} sources`,
    queries,
    sources: sources.map(({ url, title }) => ({ url, title })),
    done: sources.length,
    total: sources.length,
  });
  return {
    question: input.question,
    queries,
    sources,
    failed,
    note: "Write a thorough answer from these sources. Lead with the direct answer, then the detail, organised with headings or lists if it helps. Cite each claim inline as [n](url) using the source numbers above. Say where sources disagree or where they are thin.",
  };
}
