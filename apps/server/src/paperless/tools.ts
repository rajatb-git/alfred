import type { PaperlessReadResult, PaperlessSearchResult } from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { registerToolset } from "../agent/toolsets";
import { services } from "../services";
import { getPaperless, PaperlessError, readPaperless, type SavedPaperless } from "./connection";

type Page<T> = { count: number; results: T[] };
type Named = { id: number; name: string };
type Document = {
  id: number;
  title: string;
  content?: string;
  created?: string;
  correspondent?: number | null;
  document_type?: number | null;
  tags?: number[];
  __search_hit__?: { highlights?: string };
};

const RESULTS = 10;
const READ_CHARS = 10_000;

async function connected(): Promise<SavedPaperless> {
  const paperless = await getPaperless(services().db);
  if (!paperless) throw new PaperlessError("Paperless isn't connected. Connect it in Settings.");
  return paperless;
}

const linkTo = (paperless: SavedPaperless, id: number) =>
  `${paperless.url}/documents/${id}/details`;

export const paperlessSearchTool = createTool({
  id: TOOL.paperlessSearch,
  description:
    "Search the owner's scanned documents in Paperless by the words in them. Every word has to be in the document, so use one to three telling words, such as a company and a year, and try fewer or other words when nothing comes back. Leave query out for the newest documents.",
  inputSchema: z.object({
    query: z.string().optional().describe('Such as "insurance car" or "property tax 2025"'),
  }),
  execute: async ({ query }, { abortSignal }): Promise<PaperlessSearchResult> => {
    try {
      const paperless = await connected();
      const params = new URLSearchParams({ page_size: String(RESULTS) });
      if (query?.trim()) params.set("query", query.trim());
      else params.set("ordering", "-created");
      const names = (kind: string) =>
        readPaperless<Page<Named>>(paperless, `/${kind}/?page_size=1000`, abortSignal);
      const [found, correspondents, types, tags] = await Promise.all([
        readPaperless<Page<Document>>(paperless, `/documents/?${params}`, abortSignal),
        names("correspondents"),
        names("document_types"),
        names("tags"),
      ]);
      const nameOf = (list: Page<Named>, id?: number | null) =>
        list.results.find((item) => item.id === id)?.name;
      return {
        total: found.count,
        documents: found.results.map((doc) => ({
          id: doc.id,
          title: doc.title,
          date: doc.created?.slice(0, 10),
          correspondent: nameOf(correspondents, doc.correspondent),
          type: nameOf(types, doc.document_type),
          tags: (doc.tags ?? []).flatMap((id) => nameOf(tags, id) ?? []),
          excerpt: (doc.__search_hit__?.highlights ?? doc.content ?? "")
            .replace(/<[^>]*>/g, "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 300),
          url: linkTo(paperless, doc.id),
        })),
      };
    } catch (error) {
      return { documents: [], total: 0, error: (error as Error).message };
    }
  },
});

export const paperlessReadTool = createTool({
  id: TOOL.paperlessRead,
  description:
    "Read a document from Paperless by its id from paperless_search. A long one comes in parts: pass next from the last answer as start to go on.",
  inputSchema: z.object({
    id: z.number().int().positive(),
    start: z.number().int().min(0).optional(),
  }),
  execute: async ({ id, start = 0 }, { abortSignal }): Promise<PaperlessReadResult> => {
    try {
      const paperless = await connected();
      const doc = await readPaperless<Document>(paperless, `/documents/${id}/`, abortSignal);
      const content = doc.content ?? "";
      const end = start + READ_CHARS;
      return {
        title: doc.title,
        url: linkTo(paperless, id),
        text: content.slice(start, end) || "Paperless found no text in this document.",
        ...(content.length > end ? { next: end } : {}),
      };
    } catch (error) {
      return { error: (error as Error).message };
    }
  },
});

registerToolset({
  id: "paperless",
  summary:
    "the owner's scanned papers: insurance and when it renews, tax bills, receipts, contracts, guarantees, letters and certificates",
  describe: () =>
    "paperless_*: the owner's scanned papers, in Paperless. Find documents with paperless_search, then read the likeliest with paperless_read before answering: an excerpt isn't enough for a date or an amount. Name the document you answered from and link to its url. The text comes from scans, so say so when a number looks misread.",
  tools: async () => {
    if (!(await getPaperless(services().db))) return {};
    return {
      [TOOL.paperlessSearch]: paperlessSearchTool,
      [TOOL.paperlessRead]: paperlessReadTool,
    };
  },
});
