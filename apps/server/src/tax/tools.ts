import { type TaxResult, TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { readContext } from "../agent/context";
import { registerToolset } from "../agent/toolsets";
import { freshen, watchState } from "../google/gmail/watch";
import { todayIn } from "../manuals/upkeep";
import { services } from "../services";
import { SETTING } from "../settings/store";
import { findPaper, lookForTaxPapers } from "./check";
import { keepPaper, listPapers, savePaper, taxYear } from "./store";

export const taxListTool = createTool({
  id: TOOL.taxList,
  description:
    "The tax forms the owner should get this season, such as W-2s and 1099s: which are here and which are still to come.",
  inputSchema: z.object({}),
  execute: async (_input, { requestContext }): Promise<TaxResult> => {
    const { db } = services();
    const note = await freshen(db, SETTING.tax, lookForTaxPapers);
    const list = await listPapers(db, todayIn(readContext(requestContext).timezone));
    return { ...list, ...(note ? { note } : {}) };
  },
});

export const taxAddTool = createTool({
  id: TOOL.taxAdd,
  description: "Put a tax form on the list that the owner says they should get.",
  inputSchema: z.object({
    payer: z.string().trim().min(1).max(80).describe("Who sends it, such as their employer's name"),
    form: z.string().trim().max(40).optional().describe("Such as W-2 or 1099-INT, if they said"),
  }),
  execute: async ({ payer, form }, { requestContext }): Promise<TaxResult> => {
    const { db } = services();
    const today = todayIn(readContext(requestContext).timezone);
    const forms = form ? [form.toUpperCase()] : [];
    await savePaper(db, { payer, year: taxYear(today), forms });
    return { note: `${payer} is on the list. ${(await listPapers(db, today)).summary}` };
  },
});

export const taxMarkTool = createTool({
  id: TOOL.taxMark,
  description:
    "Note that the owner has a tax form already, such as one that came by post, or that a payer won't send one.",
  inputSchema: z.object({
    payer: z.string().trim().min(1).describe("Who it's from, as in tax_list"),
    change: z.enum(["got_it", "not_coming"]),
  }),
  execute: async ({ payer, change }, { requestContext }): Promise<TaxResult> => {
    const { db } = services();
    const today = todayIn(readContext(requestContext).timezone);
    const paper = await findPaper(db, payer, today);
    if (!paper) {
      const { papers } = await listPapers(db, today);
      const names = papers.map((item) => item.payer).join(", ") || "nobody";
      return { error: `No one payer on the list fits "${payer}". It has: ${names}.` };
    }
    await keepPaper(
      db,
      change === "got_it" ? { ...paper, readyOn: today } : { ...paper, isHidden: true },
    );
    const done = change === "got_it" ? "is marked as here" : "is off the list";
    return { note: `${paper.payer} ${done}. ${(await listPapers(db, today)).summary}` };
  },
});

registerToolset({
  id: "tax",
  // The examples, as small models otherwise only say that they've noted it.
  summary:
    "the owner's tax forms: writing down that one is here, as in 'my W-2 came in the mail', that they expect one, as in 'I'll get a W-2 from Acme', or that one isn't coming; and which W-2s and 1099s are still missing",
  describe: () =>
    "tax_*: collected from the owner's emails. In tax_list, summary says what's here and what's missing, and says has each one's day: use those, and don't count yourself. When they say one came, call tax_mark; it isn't noted until you do. The forms themselves are on each payer's own site. You only collect them: give no tax advice, work out no tax, and say they should ask a tax professional.",
  tools: async () =>
    (await watchState(services().db, SETTING.tax)).enabled
      ? {
          [TOOL.taxList]: taxListTool,
          [TOOL.taxAdd]: taxAddTool,
          [TOOL.taxMark]: taxMarkTool,
        }
      : {},
});
