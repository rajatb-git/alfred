import type { BillsListResult, BillUpdateResult } from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { readContext } from "../agent/context";
import { registerToolset } from "../agent/toolsets";
import { todayIn } from "../manuals/upkeep";
import { services } from "../services";
import { getSetting, SETTING } from "../settings/store";
import { type BillSettings, checkBills } from "./check";
import { getBill, keepBill, listBills, markPaid, totalOf } from "./store";

const FRESH_MS = 10 * 60_000;
const WAIT_MS = 45_000;

export const billsListTool = createTool({
  id: TOOL.billsList,
  description:
    "List the owner's bills and subscriptions from their email: what's due and when, what renews, what each costs, prices that went up, and what the subscriptions come to in a month.",
  inputSchema: z.object({}),
  execute: async (_input, { requestContext }): Promise<BillsListResult> => {
    const { db } = services();
    const before = await getSetting<BillSettings>(db, SETTING.bills);
    if (!before?.enabled) return { bills: [], error: "Bills are off in Settings." };
    let waiting = false;
    if (!before.checkedAt || Date.parse(before.checkedAt) < Date.now() - FRESH_MS) {
      // The first look can take a long while, so this answers with what's there by then.
      waiting = await Promise.race([
        checkBills(db).then(() => false),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(true), WAIT_MS)),
      ]);
    }
    const settings = await getSetting<BillSettings>(db, SETTING.bills);
    const today = todayIn(readContext(requestContext).timezone);
    const bills = await listBills(db, today);
    let note: string | undefined;
    if (waiting) note = "Alfred is still reading billing emails, so some may be missing.";
    else if (settings?.error) {
      note = `The last look for new emails didn't work, so this may be old: ${settings.error}`;
    }
    return { today, total: totalOf(bills), bills, ...(note ? { note } : {}) };
  },
});

export const billsUpdateTool = createTool({
  id: TOOL.billsUpdate,
  description:
    "Note that the owner has paid a bill, or take one off the list for good when it isn't theirs or isn't a bill. It pays and cancels nothing.",
  inputSchema: z.object({
    id: z.string().describe("The bill's id, from bills_list"),
    change: z.enum(["paid", "remove"]),
  }),
  execute: async ({ id, change }, { requestContext }): Promise<BillUpdateResult> => {
    const { db } = services();
    const today = todayIn(readContext(requestContext).timezone);
    const bill = await getBill(db, id);
    if (!bill) return { error: "There's no such bill. Look at bills_list for its id." };
    if (change === "remove") {
      await keepBill(db, { ...bill, hidden: true });
      return { note: `${bill.payee} is off the list.` };
    }
    await markPaid(db, bill, today);
    return { bill: (await listBills(db, today)).find((item) => item.id === id) };
  },
});

registerToolset({
  id: "bills",
  // The example, as small models otherwise only say that they've noted it.
  summary:
    "the owner's bills and subscriptions: writing down that they paid one, as in 'I paid the power bill'; what's due, what they pay each month, when something renews, and whether a price went up",
  describe: () =>
    "bills_*: read from the owner's billing emails. In bills_list, says has each one's cost and day in words: use those, and total for what the subscriptions come to; don't add up or count days yourself. When they say they paid one, find its id with bills_list, then call bills_update; it isn't noted until you do. It only knows what came by email, so say that when something isn't there. You can't pay or cancel anything: say so, and that they do it on the company's own site.",
  tools: async () => {
    const settings = await getSetting<BillSettings>(services().db, SETTING.bills);
    return settings?.enabled
      ? { [TOOL.billsList]: billsListTool, [TOOL.billsUpdate]: billsUpdateTool }
      : {};
  },
});
