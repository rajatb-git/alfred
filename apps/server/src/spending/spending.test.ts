import type { SpendingChange, SpendingReport, SpendingState } from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeRequestContext } from "../agent/context";
import { setPushSend } from "../push/push";
import { pushRoutes } from "../push/routes";
import { createFakePlaid, purchase } from "../testing/fake-plaid";
import { createHarness, json } from "../testing/harness";
import { setPlaidFetch } from "./plaid";
import { spendingRoutes } from "./routes";
import { daysOf } from "./store";
import { linking, syncSpending } from "./sync";
import { spendingMoveTool, spendingReportTool } from "./tools";

const NOW = new Date("2026-12-27T18:00:00Z");
const HISTORY = [
  purchase("a", "2026-11-03", 100, "Costco", "GENERAL_MERCHANDISE_SUPERSTORES"),
  purchase("b", "2026-11-20", 40.1, "Pho 79", "FOOD_AND_DRINK_RESTAURANT"),
  purchase("c", "2026-11-29", 60, "Pho 79", "FOOD_AND_DRINK_RESTAURANT"),
  purchase("d", "2026-12-02", 0.1, "Slow Drip", "FOOD_AND_DRINK_COFFEE"),
  purchase("e", "2026-12-05", 0.2, "Slow Drip", "FOOD_AND_DRINK_COFFEE"),
  // Bought on the last of November, though the bank settled it in December.
  purchase("f", "2026-12-01", 25, "Shell", "TRANSPORTATION_GAS", { authorized_date: "2026-11-30" }),
  purchase("g", "2026-12-10", 120, "Costco", "GENERAL_MERCHANDISE_SUPERSTORES"),
  purchase("h", "2026-12-12", -20, "Costco", "GENERAL_MERCHANDISE_SUPERSTORES"),
  // None of these is spending: paying the card, however it's marked, a transfer, and cash back.
  purchase("i", "2026-12-15", -900, "Autopay", "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"),
  purchase("j", "2026-12-16", -50, "Mobile payment", "GENERAL_SERVICES_OTHER", {
    name: "CAPITAL ONE MOBILE PYMT PAYMENT",
  }),
  purchase("k", "2026-12-17", 300, "Zelle", "TRANSFER_IN_ACCOUNT_TRANSFER"),
  purchase("l", "2026-12-18", -12, "Cash back", "INCOME_OTHER"),
  // A purchase that was only held, and then went away.
  purchase("m", "2026-12-20", 75, "Grand Hotel", "FOOD_AND_DRINK_RESTAURANT", { pending: true }),
  { removed: "m" },
];
let pushed: { title: string; body: string }[] = [];

beforeEach(() => {
  pushed = [];
  setPushSend((async (_sub: unknown, payload: string) => {
    pushed.push(JSON.parse(payload));
    return { statusCode: 201, body: "", headers: {} };
  }) as never);
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  setPlaidFetch(null);
  setPushSend(null);
  linking.token = undefined;
  linking.error = null;
});

async function setup(options: Parameters<typeof createFakePlaid>[0] = { history: HISTORY }) {
  const plaid = createFakePlaid(options);
  setPlaidFetch(plaid.fetcher);
  const h = await createHarness({ routes: [spendingRoutes, pushRoutes] });
  await h.request(
    "/api/push/subscriptions",
    json({ endpoint: "https://push.example.com/1", keys: { p256dh: "k", auth: "a" } }),
  );
  const call = async (path: string, body?: object, method = "PUT") => {
    const res = await h.request(
      `/api/spending${path}?timezone=UTC`,
      body ? { ...json(body), method } : { method },
    );
    return (await res.json()) as SpendingState & { error?: string; url?: string };
  };
  const keys = (secret = "good-secret") => call("/keys", { clientId: "id", secret });
  const state = () => call("", undefined, "GET");
  /** Signs in at the bank, and waits for the pretend Plaid to say so. */
  const connect = async () => {
    await keys();
    await call("/link", {}, "POST");
    await vi.waitFor(async () => expect((await state()).banks[0]?.checkedAt).toBeTruthy(), 9000);
  };
  const run = <T>(tool: { execute?: unknown }, input: object) => {
    const requestContext = makeRequestContext({
      threadId: "t",
      modelId: "m",
      think: false,
      toolsets: ["spending"],
      timezone: "UTC",
      now: NOW,
    });
    return (tool.execute as (i: object, c: object) => Promise<T>)(input, { requestContext });
  };
  return { h, plaid, call, keys, state, connect, run };
}

describe("connecting", () => {
  it("takes keys that work, says which kind they are, and keeps them to itself", async () => {
    const { h, keys } = await setup({ env: "sandbox" });
    expect((await keys("wrong")).error).toMatch(/turned the keys down.*Production secret/);
    expect(await keys()).toMatchObject({ keys: "sandbox", banks: [] });
    const saved = await h.services.db.execute("SELECT value FROM settings WHERE key = 'plaid'");
    expect(String(saved.rows[0]!.value)).not.toContain("good-secret");
  });

  it("only asks for transactions, and brings them in once the owner has signed in", async () => {
    const { h, plaid, connect, state } = await setup();
    await connect();
    const asked = plaid.calls.filter(({ path }) => path === "/link/token/create").at(-1)!;
    expect(asked.body).toMatchObject({ products: ["transactions"], hosted_link: {} });
    const { banks, isLinking, month } = await state();
    expect(isLinking).toBe(false);
    expect(banks).toEqual([
      expect.objectContaining({ name: "Capital One", accounts: ["Venture, ending 4421"] }),
    ]);
    expect(JSON.stringify(banks)).not.toContain("token");
    const kept = await h.services.db.execute("SELECT bank FROM spending_banks");
    expect(String(kept.rows[0]!.bank)).not.toContain("access-item-1");
    // Payments, transfers and the hold that went away aren't spending; the refund is taken off.
    expect(month.total).toBe(100.3);
    expect(month.categories.map((c) => [c.name, c.spent])).toEqual([
      ["Shopping", 100],
      ["Dining", 0.3],
    ]);
  }, 15_000);

  it("says once when a bank needs signing in to again, and picks up after it", async () => {
    const { h, plaid, connect, state, call } = await setup();
    await connect();
    const item = plaid.items.get("access-item-1")!;
    item.signedOut = true;
    await syncSpending(h.services.db);
    await syncSpending(h.services.db);
    expect(pushed.map(({ title }) => title)).toEqual(["Sign in to Capital One again"]);
    expect((await state()).banks[0]).toMatchObject({ needsSignIn: true });
    item.transactions.push(purchase("n", "2026-12-26", 9, "Pho 79", "FOOD_AND_DRINK_RESTAURANT"));
    await call("/link", { bank: "item-1" }, "POST");
    await vi.waitFor(async () => expect((await state()).banks[0]!.needsSignIn).toBe(false), 9000);
    const after = await state();
    // The same connection, as the free plan has ten and never gives one back.
    expect(after.banks).toHaveLength(1);
    expect(after.month.total).toBe(109.3);
  }, 25_000);

  it("removes a bank at Plaid too, with everything from it", async () => {
    const { plaid, connect, call } = await setup();
    await connect();
    expect((await call("/keys", undefined, "DELETE")).error).toMatch(/Remove your banks first/);
    const after = await call("/banks/item-1", undefined, "DELETE");
    expect(after).toMatchObject({ banks: [], month: { total: 0 } });
    expect(plaid.items.size).toBe(0);
    expect((await call("/keys", undefined, "DELETE")).keys).toBeNull();
  }, 15_000);
});

describe("asking about it", () => {
  it("compares a month so far with the same days of the one before", async () => {
    const { connect, run, call } = await setup();
    await connect();
    await call("/budgets", { category: "Dining", amount: 50 });
    const report = (input: object) => run<SpendingReport>(spendingReportTool, input);
    const dining = await report({ period: "this_month", category: "Dining" });
    // Ten cents and twenty are thirty, and November 29 isn't one of the same days.
    expect(dining.says).toBe(
      "You spent $0.30 on dining, December 1 to 27, in 2 purchases. $49.70 is left of your $50.00 a month for dining.",
    );
    // November 1 is before the first thing known, so there's nothing fair to compare with.
    expect(dining.before).toBeUndefined();
    const week = await report({ period: "2026-12-06 to 2026-12-12" });
    expect(week.says).toBe(
      "You spent $100.00, December 6 to 12, in 2 purchases. That's $14.70 more than November 29 to December 5 ($85.30).",
    );
    const november = await report({ period: "2026-11", merchant: "pho" });
    expect(november.says).toBe("You spent $100.10 at Pho 79, November 2026, in 2 purchases.");
    expect((await report({ period: "next month" })).error).toMatch(/isn't a time/);
  }, 15_000);

  it("counts a shop as the owner says, for before and after", async () => {
    const { connect, run, state } = await setup();
    await connect();
    const move = (merchant: string) =>
      run<SpendingChange>(spendingMoveTool, { merchant, category: "Groceries" });
    expect((await move("costco")).says).toBe("Costco now counts as groceries.");
    expect((await state()).month.categories[0]).toMatchObject({ name: "Groceries", spent: 100 });
    expect((await move("nowhere")).error).toMatch(/nothing changed/);
  }, 15_000);

  it("tells of a budget that's passed, once", async () => {
    const { h, connect, call } = await setup();
    await connect();
    await call("/budgets", { category: "Shopping", amount: 80 });
    await syncSpending(h.services.db);
    await syncSpending(h.services.db);
    expect(pushed).toEqual([
      expect.objectContaining({
        title: "Over your shopping budget",
        body: "$100.00 so far this month, of $80.00.",
      }),
    ]);
  }, 15_000);

  it("knows which days a time is about", () => {
    const days = (period: string, today: string) => daysOf(period, today);
    // March so far next to February, which is shorter.
    expect(days("this month", "2026-03-31")).toEqual({
      from: "2026-03-01",
      to: "2026-03-31",
      before: { from: "2026-02-01", to: "2026-02-28" },
    });
    expect(days("this_month", "2026-03-30")!.before).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(days("last_month", "2026-01-15")).toMatchObject({
      from: "2025-12-01",
      to: "2025-12-31",
    });
    // December 27 is a Sunday.
    expect(days("this_week", "2026-12-29")).toEqual({
      from: "2026-12-27",
      to: "2026-12-29",
      before: { from: "2026-12-20", to: "2026-12-22" },
    });
    expect(days("last_30_days", "2026-12-30")).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-30",
    });
    expect(days("2027-02", "2026-12-27")).toBeUndefined();
  });
});
