import {
  SPENDING_CATEGORIES,
  type SpendingChange,
  type SpendingCheck,
  type SpendingReport,
  TOOL,
} from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { readContext } from "../agent/context";
import { registerToolset } from "../agent/toolsets";
import { todayIn } from "../manuals/upkeep";
import { services } from "../services";
import { daysOf, dollars, listBanks, reportOf, setBudget, setMerchant } from "./store";
import { syncSpending } from "./sync";
import { listAlerts } from "./watch";

const FRESH_MS = 30 * 60_000;
const WAIT_MS = 15_000;
const category = z.enum(SPENDING_CATEGORIES);

export const spendingReportTool = createTool({
  id: TOOL.spendingReport,
  description:
    "What the owner spent on their cards: in all, by category, by merchant and each purchase, next to the time before and their budgets.",
  inputSchema: z.object({
    period: z
      .string()
      .describe(
        "today, yesterday, this_week, last_week, this_month, last_month, last_30_days (any number), this_year, last_year, a month as 2026-11, or days as 2026-11-03 to 2026-11-09",
      ),
    category: category.optional().describe("Only if they ask about one. Restaurants are Dining"),
    merchant: z.string().optional().describe("Only if they ask about one shop or company"),
  }),
  execute: async (input, { requestContext }): Promise<SpendingReport | { error: string }> => {
    const { db } = services();
    const today = todayIn(readContext(requestContext).timezone);
    const days = daysOf(input.period, today);
    if (!days) {
      return {
        error: `"${input.period}" isn't a time that can be looked up, or hasn't come yet. Use one like this_month, 2026-11, or 2026-11-03 to 2026-11-09.`,
      };
    }
    const isOld = (await listBanks(db)).some(
      ({ checkedAt }) => !checkedAt || Date.parse(checkedAt) < Date.now() - FRESH_MS,
    );
    if (isOld) {
      const wait = new Promise((resolve) => setTimeout(resolve, WAIT_MS));
      await Promise.race([syncSpending(db), wait]);
    }
    const banks = await listBanks(db);
    const notes = banks.flatMap(({ name, needsSignIn, error, isFilling }) => {
      if (needsSignIn)
        return `${name} needs signing in to again in Settings, Spending, so it's out of date.`;
      if (error) return `${name} couldn't be reached just now, so it may be out of date.`;
      return isFilling ? `${name}'s older purchases are still coming in.` : [];
    });
    const report = await reportOf(db, days, today, input);
    return notes.length ? { ...report, note: notes.join(" ") } : report;
  },
});

export const spendingBudgetTool = createTool({
  id: TOOL.spendingBudget,
  description: "Set what the owner wants to spend on a category in a month, or take it away.",
  inputSchema: z.object({
    category,
    amount: z.number().min(0).describe("Dollars a month. 0 takes the budget away"),
  }),
  execute: async ({ category: name, amount }): Promise<SpendingChange> => {
    await setBudget(services().db, name, amount);
    return {
      says: amount
        ? `The budget for ${name.toLowerCase()} is ${dollars(amount)} a month. You're told if you go over it.`
        : `There's no budget for ${name.toLowerCase()} any more.`,
    };
  },
});

export const spendingMoveTool = createTool({
  id: TOOL.spendingMove,
  description:
    "Count a shop or company under another category, for what's been bought there and from here on, such as Costco as Groceries.",
  inputSchema: z.object({ merchant: z.string().min(2), category }),
  execute: async ({ merchant, category: name }): Promise<SpendingChange> => {
    const moved = await setMerchant(services().db, merchant, name);
    return moved.length
      ? {
          says: `${moved.join(", ")} now ${moved.length === 1 ? "counts" : "count"} as ${name.toLowerCase()}.`,
        }
      : {
          error: `There's no purchase at "${merchant}", so nothing changed. Ask how it's written on their card.`,
        };
  },
});

export const spendingCheckTool = createTool({
  id: TOOL.spendingCheck,
  description:
    "What looks off on the owner's cards: something charged twice, subscriptions, and refunds that never came.",
  inputSchema: z.object({}),
  execute: async (_input, { requestContext }): Promise<SpendingCheck> => {
    const today = todayIn(readContext(requestContext).timezone);
    const alerts = await listAlerts(services().db, today);
    return alerts.length ? { alerts } : { alerts, note: "Nothing looks off on their cards." };
  },
});

registerToolset({
  id: "spending",
  // The examples, as small models otherwise only say that they've noted it.
  summary:
    "the owner's card spending: writing down what a shop counts as, as in 'Costco should count as groceries', or a budget, as in 'set a grocery budget of 600'; how much they spent, on what and where, this month or any time; and whether anything was charged twice or a refund is missing",
  describe: () =>
    "spending_*: the owner's card purchases. In spending_report, says has the total, how it compares and what's left of a budget, in finished sentences: use those, and never add up or compare yourself. Payments to a card and transfers aren't spending, so they're left out. When they say what a shop counts as, call spending_move; it isn't noted until you do. You can't pay, move or dispute anything: say so.",
  tools: async () =>
    (await listBanks(services().db)).length
      ? {
          [TOOL.spendingReport]: spendingReportTool,
          [TOOL.spendingBudget]: spendingBudgetTool,
          [TOOL.spendingMove]: spendingMoveTool,
          [TOOL.spendingCheck]: spendingCheckTool,
        }
      : {},
});
