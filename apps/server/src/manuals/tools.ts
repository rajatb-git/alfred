import type { ManualFindResult, ManualRecord, ManualSaveResult } from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { registerToolset } from "../agent/toolsets";
import { services } from "../services";
import { readExtract } from "../uploads/store";
import { findManual, saveManual } from "./save";
import { listManuals } from "./store";

const PAGES = 5;
const PAGE_CHARS = 3000;

const SMALL_WORDS = new Set(
  "a an and are can do does for from get how i in is it my of on or should the this to what when where which why with you your".split(
    " ",
  ),
);

/** The words that matter, without their endings, so "cleaning" finds "clean". */
const wordsOf = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((word) => word.length > 1 && !SMALL_WORDS.has(word))
    .map((word) => (word.length > 4 ? word.replace(/(ing|ed|es|s|e)$/, "") : word));

const nameOf = (manual: ManualRecord) => `${manual.product}, ${manual.model}`;

type Page = ManualFindResult["pages"][number];

/** The pages that best match a question: rare words count for more than common ones. */
export function bestPages(pages: Page[], question: string): Page[] {
  const wanted = [...new Set(wordsOf(question))];
  const counted = pages.map((page) => {
    const counts = new Map<string, number>();
    for (const word of wordsOf(page.text)) counts.set(word, (counts.get(word) ?? 0) + 1);
    return { page, counts };
  });
  const weights = wanted.map((word) => {
    const having = counted.filter(({ counts }) => counts.has(word)).length;
    return Math.log(1 + pages.length / (having || 1));
  });
  return counted
    .map(({ page, counts }) => {
      const score = wanted.reduce((sum, word, i) => {
        const times = counts.get(word) ?? 0;
        return sum + (weights[i]! * times) / (times + 1);
      }, 0);
      return { page, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, PAGES)
    .map(({ page }) => page)
    .sort((a, b) => (a.page ?? 0) - (b.page ?? 0));
}

export const manualsFindTool = createTool({
  id: TOOL.manualsFind,
  description:
    "Look something up in a saved manual. Gives the pages that best match the question. Pass page to read a page and the one after it, when the instructions carry on.",
  inputSchema: z.object({
    product: z.string().describe("The product or model, as saved, such as espresso machine"),
    question: z.string().describe('What to look for, such as "clean the group head"'),
    page: z.number().int().min(1).optional(),
  }),
  execute: async ({ product, question, page }): Promise<ManualFindResult> => {
    const { db, config } = services();
    const saved = await listManuals(db);
    // The manuals whose name has the most of the words asked for; two can be for one product.
    const asked = new Set(wordsOf(product));
    const matches = saved.map((manual) => ({
      manual,
      hits: new Set(wordsOf(nameOf(manual)).filter((word) => asked.has(word))).size,
    }));
    const most = Math.max(0, ...matches.map(({ hits }) => hits));
    if (most === 0) {
      return {
        pages: [],
        error: `There's no saved manual for "${product}". Saved: ${saved.map(nameOf).join("; ") || "none"}.`,
      };
    }
    const pages: Page[] = [];
    for (const { manual } of matches.filter(({ hits }) => hits === most)) {
      const extracted = await readExtract(config.dataDir, manual.uploadId);
      const base = { manual: nameOf(manual), uploadId: manual.uploadId };
      if (extracted?.pages) {
        for (const [i, text] of extracted.pages.entries())
          pages.push({ ...base, page: i + 1, text });
      } else {
        // A web page has no pages, so it's cut into pieces of about one.
        for (const text of extracted?.text.match(/[\s\S]{1,2500}(?:\n|$)|[\s\S]{1,2500}/g) ?? []) {
          pages.push({ ...base, text });
        }
      }
    }
    const found = page
      ? pages.filter((p) => p.page === page || p.page === page + 1)
      : bestPages(pages, question);
    if (!found.length) {
      return { pages: [], error: "The manual says nothing about that. Try other words." };
    }
    return { pages: found.map((p) => ({ ...p, text: p.text.slice(0, PAGE_CHARS) })) };
  },
});

export const manualsSaveTool = createTool({
  id: TOOL.manualsSave,
  description:
    "Find a product's manual on the web and save it for good. The product and the exact model are enough: this does the searching, and checks that the manual is for that model. Only pass url or uploadId when the owner gave the manual themselves.",
  inputSchema: z.object({
    product: z.string().min(2).max(80).describe("What it is, such as Espresso machine"),
    model: z.string().min(2).max(80).describe("Make and exact model, such as Breville BES500"),
    url: z.string().optional().describe("The manual's web address, if the owner gave one"),
    uploadId: z.string().optional().describe('A file in this chat, such as "upl_..."'),
  }),
  execute: async (input, { abortSignal }): Promise<ManualSaveResult> =>
    input.url || input.uploadId ? saveManual(input, abortSignal) : findManual(input, abortSignal),
});

registerToolset({
  id: "manuals",
  tools: () => ({ [TOOL.manualsFind]: manualsFindTool, [TOOL.manualsSave]: manualsSaveTool }),
  // Its own group, not a summary, so the line can name what's saved. A small model then sees that
  // "my espresso machine" is in here.
  groups: async () => {
    const saved = (await listManuals(services().db)).map(nameOf).join("; ") || "none yet";
    return [
      {
        name: "manuals",
        summary: `how to use, clean, descale, fix or look after an appliance or product the owner has, and what its lights and error codes mean, from its own manual. Also saves new manuals. Saved now: ${saved}`,
        notes: `manuals_*: the manuals of things the owner has. Saved: ${saved}.
For a question about one of these, call manuals_find and answer only from the pages it gives, step by step, naming the page. Don't answer from general knowledge, as models differ.
For something not saved, offer to find its manual. It needs the make and exact model: ask for it, and say it's on a label under or behind the product. Then call manuals_save with them; it does the searching itself.`,
        tools: [TOOL.manualsFind, TOOL.manualsSave],
      },
    ];
  },
});
