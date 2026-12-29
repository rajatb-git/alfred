import type { AccountWeek, MoneyWeek } from "@alfred/shared";
import { listBills, money } from "../bills/store";
import { all, type Db, one, run } from "../db/client";
import { watchState } from "../google/gmail/watch";
import { addDays, isoDate, localParts, parseIsoDate, weekdayOf } from "../lib/zoned-time";
import { sendPush } from "../push/push";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { daysOf, dollars, listBanks, reportOf } from "../spending/store";
import { readAccounts } from "./accounts";

export type SavedMoney = {
  enabled: boolean;
  timezone: string;
  /** The last Sunday it went out. */
  sentOn?: string;
};
export const NO_MONEY: SavedMoney = { enabled: false, timezone: "UTC" };

const CHECK_EVERY_MS = 30 * 60_000;
const NOTIFY_HOUR = 9;
const KEEP_DAYS = 60;
/** Alfred may have been off a week ago, and then a day or two before will do. */
const NEAR_DAYS = 3;

/** Notes what each account is worth today, as the dashboard keeps that only for all of them. */
export async function noteWorth(db: Db, timezone: string): Promise<void> {
  const found = await readAccounts(db);
  if (!found) return;
  const today = localParts(Date.now(), timezone);
  for (const { id, totalValue } of found.accounts) {
    await run(db, "INSERT OR REPLACE INTO account_worth (day, account, worth) VALUES (?, ?, ?)", [
      isoDate(today),
      id,
      totalValue,
    ]);
  }
  await run(db, "DELETE FROM account_worth WHERE day < ?", [isoDate(addDays(today, -KEEP_DAYS))]);
}

/** Each account now, against a week ago. */
async function accountsWeek(db: Db, inDays: (days: number) => string) {
  const found = await readAccounts(db);
  if (!found) return undefined;
  const weekAgo = await one<{ day: string | null }>(
    db,
    "SELECT MAX(day) AS day FROM account_worth WHERE day <= ? AND day >= ?",
    [inDays(-7), inDays(-7 - NEAR_DAYS)],
  );
  const rows = await all<{ account: string; worth: number }>(
    db,
    "SELECT account, worth FROM account_worth WHERE day = ?",
    [weekAgo?.day ?? ""],
  );
  const before = new Map(rows.map(({ account, worth }) => [account, worth]));
  return found.accounts.map(({ id, name, totalValue }): AccountWeek => {
    const was = before.get(id);
    if (!was) return { id, name, worth: totalValue, says: "Not known a week ago." };
    const change = Math.round((totalValue - was) * 100) / 100;
    const share = Math.abs((change / was) * 100).toFixed(1);
    return {
      id,
      name,
      worth: totalValue,
      change,
      says: change
        ? `${change > 0 ? "Up" : "Down"} ${dollars(Math.abs(change))} (${share}%).`
        : "The same as a week ago.",
    };
  });
}

/** What has to be paid or renews until a day, with what's late. */
async function billsUntil(db: Db, today: string, until: string) {
  return (await listBills(db, today)).filter(
    ({ kind, status, due }) =>
      status === "failed" ||
      (due && due <= until && (status === "due" || (kind === "subscription" && status === "paid"))),
  );
}

export async function readWeek(db: Db, timezone: string): Promise<Omit<MoneyWeek, "isOn">> {
  const today = isoDate(localParts(Date.now(), timezone));
  const inDays = (days: number) => isoDate(addDays(parseIsoDate(today)!, days));
  const problems: string[] = [];
  const accounts = await accountsWeek(db, inDays).catch((error) => {
    problems.push(`Your accounts couldn't be looked at. ${(error as Error).message}`);
    return undefined;
  });
  const week = daysOf(`${inDays(-7)} to ${inDays(-1)}`, today)!;
  const report = await reportOf(db, week, today);
  const spending = (await listBanks(db)).length > 0 ? report : undefined;
  const { enabled, checkedAt } = await watchState(db, SETTING.bills);
  // Before the mail has been read once, it isn't known.
  const isReadingBills = enabled && !checkedAt;
  const bills = enabled && checkedAt ? await billsUntil(db, today, inDays(6)) : undefined;

  const opening: string[] = [];
  const known = accounts?.filter(({ change }) => change !== undefined) ?? [];
  if (known.length) {
    const change = known.reduce((sum, account) => sum + account.change!, 0);
    const way = change > 0 ? "up" : "down";
    opening.push(
      Math.abs(change) < 0.005
        ? "Your accounts are where they were a week ago."
        : `Your accounts are ${way} ${dollars(Math.abs(change))} on the week.`,
    );
  }
  if (spending) opening.push(spending.says);
  if (bills?.length) {
    const { currency } = bills[0]!;
    const hasTotal = bills.every((bill) => bill.amount && bill.currency === currency);
    const total = bills.reduce((sum, { amount = 0 }) => sum + amount, 0);
    const count = bills.length === 1 ? "There's one bill" : `There are ${bills.length} bills`;
    opening.push(`${count} this week${hasTotal ? `, ${money(total, currency)} in all` : ""}.`);
  } else if (bills) opening.push("There are no bills this week.");

  return {
    period: report.period,
    opening: opening.join(" "),
    accounts,
    spending: spending && { categories: spending.categories },
    bills: bills?.map(({ id, payee, says, status }) => ({
      id,
      payee,
      says,
      isUrgent: status === "failed",
    })),
    isReadingBills,
    problems,
  };
}

/** Notes what the accounts are worth, and sends the week on Sunday morning. */
export async function checkMoney(db: Db): Promise<void> {
  const saved = (await getSetting<SavedMoney>(db, SETTING.money)) ?? NO_MONEY;
  await noteWorth(db, saved.timezone).catch((error) =>
    console.error("[alfred] couldn't note what the accounts are worth:", (error as Error).message),
  );
  const now = localParts(Date.now(), saved.timezone);
  const day = isoDate(now);
  const isTime = weekdayOf(now) === 0 && now.hour >= NOTIFY_HOUR;
  if (!saved.enabled || !isTime || saved.sentOn === day) return;
  const { opening } = await readWeek(db, saved.timezone);
  await setSetting(db, SETTING.money, { ...saved, sentOn: day });
  if (opening)
    await sendPush(db, { title: "Your week in money", body: opening, url: "/money", tag: "money" });
}

export function startMoney(db: Db): void {
  const check = () =>
    void checkMoney(db).catch((error) =>
      console.error("[alfred] couldn't send the week's money:", error),
    );
  setInterval(check, CHECK_EVERY_MS).unref();
  check();
}
