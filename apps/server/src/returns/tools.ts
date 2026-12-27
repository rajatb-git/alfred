import { type ReturnsResult, TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { readContext } from "../agent/context";
import { registerToolset } from "../agent/toolsets";
import { freshen, watchState } from "../google/gmail/watch";
import { newId } from "../lib/ids";
import { parseIsoDate } from "../lib/zoned-time";
import { todayIn } from "../manuals/upkeep";
import { services } from "../services";
import { SETTING } from "../settings/store";
import { lookForReturns } from "./check";
import { allReturns, keepReturn, listReturns } from "./store";

export const returnsListTool = createTool({
  id: TOOL.returnsList,
  description: "What the owner bought that can still be returned, and until when.",
  inputSchema: z.object({}),
  execute: async (_input, { requestContext }): Promise<ReturnsResult> => {
    const { db } = services();
    const note = await freshen(db, SETTING.returns, lookForReturns);
    const today = todayIn(readContext(requestContext).timezone);
    return { returns: await listReturns(db, today), ...(note ? { note } : {}) };
  },
});

export const returnsAddTool = createTool({
  id: TOOL.returnsAdd,
  description:
    "Keep the last day something can be returned, when the owner tells you it. They're reminded three days before.",
  inputSchema: z.object({
    item: z.string().trim().min(1).max(120),
    store: z.string().trim().min(1).max(80).describe("Ask if they didn't say"),
    by: z.string().describe("The last day, as 2027-01-31. Ask if they didn't say; never guess"),
  }),
  execute: async ({ item, store, by }, { requestContext }): Promise<ReturnsResult> => {
    const { db } = services();
    const today = todayIn(readContext(requestContext).timezone);
    if (!parseIsoDate(by) || by < today) {
      return { error: `"${by}" isn't a day that's still to come. Ask for the last day.` };
    }
    const id = newId("ret", 8);
    await keepReturn(db, { id, item, store, by });
    return { returns: (await listReturns(db, today)).filter((entry) => entry.id === id) };
  },
});

export const returnsDoneTool = createTool({
  id: TOOL.returnsDone,
  description:
    "Take something off the list, once the owner has sent it back or decided to keep it. It sends nothing back.",
  inputSchema: z.object({
    id: z.string().describe("Its id, from returns_list"),
    sent_back: z.boolean().describe("true when they sent it back, false when they're keeping it"),
  }),
  execute: async ({ id, sent_back }, { requestContext }): Promise<ReturnsResult> => {
    const { db } = services();
    const today = todayIn(readContext(requestContext).timezone);
    const item = (await allReturns(db)).find((entry) => entry.id === id);
    if (!item) return { error: "There's no such item. Look at returns_list for its id." };
    await keepReturn(db, { ...item, isDone: true, sentBackOn: sent_back ? today : undefined });
    return { note: `${item.item} is off the list, so you won't be reminded of it.` };
  },
});

registerToolset({
  id: "returns",
  // The examples, as small models otherwise only say that they've noted it.
  summary:
    "returning what the owner bought: writing down a last day, as in 'I can return the boots until January 20', or that they sent something back or are keeping it; and what can still go back and until when",
  describe: () =>
    "returns_*: read from the owner's order emails. In returns_list, says has the last day in words: use it, and don't count days yourself. When they give a last day, call returns_add; it isn't noted until you do. Many shops don't put the day in an email, so when something isn't there, say so and offer to keep the day if they know it. You can't send anything back: they do that with the shop.",
  tools: async () =>
    (await watchState(services().db, SETTING.returns)).enabled
      ? {
          [TOOL.returnsList]: returnsListTool,
          [TOOL.returnsAdd]: returnsAddTool,
          [TOOL.returnsDone]: returnsDoneTool,
        }
      : {},
});
