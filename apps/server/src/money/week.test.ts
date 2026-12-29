import type { MoneyWeek } from "@alfred/shared";
import { afterEach, expect, it, vi } from "vitest";
import { keepBill } from "../bills/store";
import { run } from "../db/client";
import { setMcpFetch } from "../mcp/http";
import { mcpRoutes } from "../mcp/routes";
import { setPushSend } from "../push/push";
import { pushRoutes } from "../push/routes";
import { SETTING, setSetting } from "../settings/store";
import { keepBank } from "../spending/store";
import { createFakeMcpServer } from "../testing/fake-mcp-server";
import { createHarness, json } from "../testing/harness";
import { moneyRoutes } from "./routes";
import { checkMoney } from "./week";
import "../tools";

const ZONE = "America/Chicago";
const at = (time: string) => vi.setSystemTime(new Date(`${time}:00-06:00`));

afterEach(() => {
  vi.useRealTimers();
  setPushSend(null);
  setMcpFetch(null);
});

async function setup() {
  vi.useFakeTimers({ toFake: ["Date"] });
  // A Sunday, a week before the one it's about.
  at("2026-12-20T12:00");
  const pushed: { title: string; body: string; url?: string }[] = [];
  setPushSend((async (_sub: unknown, payload: string) => {
    pushed.push(JSON.parse(payload));
    return { statusCode: 201, body: "", headers: {} };
  }) as never);
  const h = await createHarness({ routes: [moneyRoutes, pushRoutes, mcpRoutes] });
  const { db } = h.services;
  const keys = { p256dh: "k", auth: "a" };
  await h.request("/api/push/subscriptions", json({ endpoint: "https://push.example/1", keys }));
  const read = async () =>
    (await (await h.request(`/api/money?timezone=${ZONE}`)).json()) as MoneyWeek;
  const turnOn = () =>
    h.request("/api/money", { ...json({ enabled: true, timezone: ZONE }), method: "PUT" });
  return { h, db, pushed, read, turnOn };
}

const bill = (id: string, more: object) => ({
  id,
  payee: id,
  kind: "bill" as const,
  currency: "USD",
  status: "due" as const,
  payments: 1,
  sender: "x.example",
  updatedAt: "2026-12-20T15:00:00Z",
  account: "a@example.com",
  threadId: "t",
  ...more,
});

it("tells of the accounts, the spending and the bills on Sunday morning, once", async () => {
  const { h, db, pushed, read, turnOn } = await setup();
  setMcpFetch(createFakeMcpServer({ dashboard: true }).fetch);
  await h.request(
    "/api/mcp/servers",
    json({ name: "Portfolio Dashboard", url: "http://d.local/mcp" }),
  );
  await turnOn();
  await checkMoney(db);
  // Nothing goes out on the day it's switched on.
  expect(pushed).toEqual([]);
  expect((await read()).accounts?.map(({ says }) => says)).toEqual([
    "Not known a week ago.",
    "Not known a week ago.",
  ]);

  await run(db, "UPDATE account_worth SET worth = 63010.55 WHERE account = 'RBMain'");
  await keepBank(db, { id: "b", name: "Bank", token: "t" } as never);
  const days = { "2026-12-10": 5, "2026-12-15": 60, "2026-12-22": 20, "2026-12-27": 900 };
  for (const [date, amount] of Object.entries(days)) {
    const spent = { accountId: "c", merchant: "Shop", amount, category: "Groceries" };
    await run(db, "INSERT INTO spending (id, bank_id, date, spent) VALUES (?, 'b', ?, ?)", [
      date,
      date,
      JSON.stringify(spent),
    ]);
  }
  await setSetting(db, SETTING.bills, {
    enabled: true,
    timezone: ZONE,
    checkedAt: "2026-12-20T15:00:00Z",
  });
  await keepBill(db, bill("Power", { amount: 98.1, due: "2026-12-30" }));
  await keepBill(db, bill("Water", { amount: 40, due: "2027-01-20" }));
  const radio = { kind: "subscription", status: "paid", every: "month", due: "2027-01-01" };
  await keepBill(db, bill("Radio", { ...radio, amount: 11.99 }));

  at("2026-12-27T08:30");
  await checkMoney(db);
  expect(pushed).toEqual([]);
  at("2026-12-27T09:05");
  await checkMoney(db);
  await checkMoney(db);
  expect(pushed).toEqual([expect.objectContaining({ title: "Your week in money", url: "/money" })]);
  const week = await read();
  expect(pushed[0]!.body).toBe(week.opening);
  expect(week.period).toBe("December 20 to 26");
  expect(week.opening).toMatch(
    /^Your accounts are up \$1,000\.00 on the week\. You spent \$20\.00, /,
  );
  expect(week.opening).toMatch(/\$40\.00 less/);
  expect(week.opening).toMatch(/There are 2 bills this week, \$110\.09 in all\.$/);
  expect(week.accounts?.map(({ name, says }) => `${name}: ${says}`)).toEqual([
    "RB Main: Up $1,000.00 (1.6%).",
    "Roth IRA: The same as a week ago.",
  ]);
});

it("says what's missing, and what couldn't be reached", async () => {
  const { h, read } = await setup();
  const { accounts, spending, bills, opening, problems, isOn } = await read();
  expect([accounts, spending, bills, isOn]).toEqual([undefined, undefined, undefined, false]);
  expect([opening, problems]).toEqual(["", []]);
  setMcpFetch(async () => {
    throw new Error("ECONNREFUSED");
  });
  await h.request("/api/mcp/servers", json({ name: "Portfolio", url: "http://gone.local/mcp" }));
  expect((await read()).problems[0]).toMatch(/^Your accounts couldn't be looked at\./);
});

it("says that bills aren't known until the mail has been read once", async () => {
  const { db, read } = await setup();
  await setSetting(db, SETTING.bills, { enabled: true, timezone: ZONE, checkedAt: null });
  expect(await read()).toMatchObject({ isReadingBills: true, opening: "" });
  const checkedAt = "2026-12-20T15:00:00Z";
  await setSetting(db, SETTING.bills, { enabled: true, timezone: ZONE, checkedAt });
  expect(await read()).toMatchObject({ bills: [], opening: "There are no bills this week." });
});
