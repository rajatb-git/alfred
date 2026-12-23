import type {
  ManualFindResult,
  ManualListResult,
  ManualSaveResult,
  UpkeepResult,
} from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { readContext } from "../agent/context";
import { registerToolset } from "../agent/toolsets";
import { services } from "../services";
import { bestPages, matchProducts, nameOf, pagesOf } from "./pages";
import { findManual, saveManual } from "./save";
import { addManual, listManuals, setDates } from "./store";
import { markDone, setUpkeep, suggestUpkeep, todayIn } from "./upkeep";

const PAGE_CHARS = 3000;

const dateField = z.string().regex(/^\d{4}-\d\d-\d\d$/, "Use a date like 2026-12-24");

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
    const saved = await listManuals(services().db);
    const matches = matchProducts(
      saved.filter((manual) => manual.uploadId),
      product,
    );
    if (!matches.length) {
      return {
        pages: [],
        error: `There's no saved manual for "${product}". Saved: ${saved.map(nameOf).join("; ") || "none"}.`,
      };
    }
    const pages = (await Promise.all(matches.map(pagesOf))).flat();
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
    "Keep a product the owner has: finds its manual on the web and saves it for good, with when it was bought and its warranty if they say. The product and the exact model are enough: this does the searching, and checks that the manual is for that model. Only pass url or uploadId when the owner gave the manual themselves.",
  inputSchema: z.object({
    product: z.string().min(2).max(80).describe("What it is, such as Espresso machine"),
    model: z.string().min(2).max(80).describe("Make and exact model, such as Breville BES500"),
    url: z.string().optional().describe("The manual's web address, if the owner gave one"),
    uploadId: z.string().optional().describe('A file in this chat, such as "upl_..."'),
    boughtOn: dateField.optional(),
    warrantyUntil: dateField.optional().describe("The day the warranty ends"),
  }),
  execute: async (input, { abortSignal }): Promise<ManualSaveResult> => {
    const { db } = services();
    const { product, model, url, uploadId, boughtOn, warrantyUntil } = input;
    const known = (await listManuals(db)).find(
      (manual) => manual.uploadId && manual.model.toLowerCase() === model.toLowerCase(),
    );
    let result: ManualSaveResult;
    if (known && !url && !uploadId) result = { manual: known };
    else if (url || uploadId) result = await saveManual(input, abortSignal);
    else result = await findManual(input, abortSignal);
    if (boughtOn || warrantyUntil) {
      // The dates are worth keeping even when there's no manual to be found.
      const manual = result.manual ?? (await addManual(db, { product, model }));
      result = {
        ...result,
        error: undefined,
        ...(result.manual ? {} : { warning: `Kept without a manual. ${result.error}` }),
        manual: await setDates(db, manual.id, { boughtOn, warrantyUntil }),
      };
    }
    if (!result.manual || known) return result;
    return { ...result, suggestions: await suggestUpkeep(result.manual) };
  },
});

export const manualsListTool = createTool({
  id: TOOL.manualsList,
  description:
    "List what the owner has: each product with when it was bought, its warranty, and its upkeep with the day each task is due.",
  inputSchema: z.object({}),
  execute: async (_input, { requestContext }): Promise<ManualListResult> => ({
    products: await listManuals(services().db),
    today: todayIn(readContext(requestContext).timezone),
  }),
});

export const manualsUpkeepTool = createTool({
  id: TOOL.manualsUpkeep,
  description:
    "Have a product's upkeep come round, such as descaling every 3 months: the owner is notified when it's due. Also changes how often a task comes round. A product that isn't saved yet is added.",
  inputSchema: z.object({
    product: z.string().min(2).max(80).describe("The product, as saved, or a new one"),
    task: z.string().min(3).max(80).describe("A few words, such as Descale or Change the filter"),
    every: z.number().int().min(1).max(100),
    unit: z.enum(["day", "week", "month", "year"]),
    lastDone: dateField.optional().describe("The day it was last done, if they said"),
  }),
  execute: async ({ product, ...task }, { requestContext }): Promise<UpkeepResult> => {
    const { db } = services();
    const matches = matchProducts(await listManuals(db), product);
    if (matches.length > 1) {
      return { error: `Say which one: ${matches.map(nameOf).join("; ")}.` };
    }
    const manual = matches[0] ?? (await addManual(db, { product, model: "" }));
    const { timezone } = readContext(requestContext);
    return { product: nameOf(manual), upkeep: await setUpkeep(db, manual, { ...task, timezone }) };
  },
});

export const manualsDoneTool = createTool({
  id: TOOL.manualsDone,
  description:
    "Note that the owner did a product's upkeep, such as descaling the espresso machine, so it's next due counting from then.",
  inputSchema: z.object({
    product: z.string(),
    task: z.string().describe("The task, as it's listed"),
    on: dateField.optional().describe("The day they did it; leave out for today"),
  }),
  execute: async ({ product, task, on }): Promise<UpkeepResult> => {
    const { db } = services();
    const tasks = matchProducts(await listManuals(db), product).flatMap((manual) =>
      manual.upkeep.map((upkeep) => ({ manual, upkeep })),
    );
    const words = task.toLowerCase().split(/\s+/);
    // The only task, or the one that shares the most words with what they said.
    const [best] = tasks
      .map((item) => ({
        ...item,
        hits: words.filter((word) => item.upkeep.task.toLowerCase().includes(word)).length,
      }))
      .filter(({ hits }) => hits > 0 || tasks.length === 1)
      .sort((a, b) => b.hits - a.hits);
    if (!best) {
      const listed = tasks.map(({ upkeep }) => upkeep.task).join("; ") || "none";
      return { error: `There's no such upkeep for "${product}". It has: ${listed}.` };
    }
    return { product: nameOf(best.manual), upkeep: await markDone(db, best.upkeep.id, on) };
  },
});

const TOOLS = {
  [TOOL.manualsFind]: manualsFindTool,
  [TOOL.manualsSave]: manualsSaveTool,
  [TOOL.manualsList]: manualsListTool,
  [TOOL.manualsUpkeep]: manualsUpkeepTool,
  [TOOL.manualsDone]: manualsDoneTool,
};

registerToolset({
  id: "manuals",
  tools: () => TOOLS,
  // Its own group, not a summary, so the line can name what's saved. A small model then sees that
  // "my espresso machine" is in here.
  groups: async () => {
    const saved = (await listManuals(services().db)).map(nameOf).join("; ") || "none yet";
    return [
      {
        name: "manuals",
        summary: `how to use, clean, descale, fix or look after an appliance or product the owner has, and what its lights and error codes mean, from its own manual. Also its warranty, writing down that they just cleaned or descaled it, when that's next due, and saving new manuals. Saved now: ${saved}`,
        notes: `manuals_*: the things the owner has, with their manuals. Saved: ${saved}.
For a question about one of these, call manuals_find and answer only from the pages it gives, step by step, naming the page. Don't answer from general knowledge, as models differ.
For something not saved, offer to find its manual. It needs the make and exact model: ask for it, and say it's on a label under or behind the product. Then call manuals_save with them; it does the searching itself. When it comes back with suggestions, list them with their pages and offer to have them come round; add the ones they want with manuals_upkeep.
When they say they've cleaned, descaled or changed something, call manuals_done. manuals_list has warranties and what's due.`,
        tools: Object.keys(TOOLS),
      },
    ];
  },
});
