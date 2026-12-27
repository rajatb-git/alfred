import type { SpendingBank, SpendingCategory, SpendingEntry, SpendingReport } from "@alfred/shared";
import { SPENDING_CATEGORIES } from "@alfred/shared";
import { all, type Db, one, run } from "../db/client";
import { addDays, isoDate, parseIsoDate } from "../lib/zoned-time";
import { getSetting, SETTING, setSetting } from "../settings/store";

/** A bank as it's kept. `token` is sealed. */
export type Bank = SpendingBank & { token: string; cursor?: string };
/** A transaction as it's kept, before the owner's own categories. */
export type Spent = Omit<SpendingEntry, "id" | "date" | "account"> & { accountId: string };

const MOST_ENTRIES = 40;
const day = (iso: string, days: number) => isoDate(addDays(parseIsoDate(iso)!, days));
export const dollars = (amount: number) =>
  amount.toLocaleString("en-US", { style: "currency", currency: "USD" });

export async function listBanks(db: Db): Promise<Bank[]> {
  const rows = await all<{ bank: string }>(db, "SELECT bank FROM spending_banks ORDER BY rowid");
  return rows.map(({ bank }) => JSON.parse(bank) as Bank);
}

export async function keepBank(db: Db, bank: Bank): Promise<void> {
  await run(db, "INSERT OR REPLACE INTO spending_banks (id, bank) VALUES (?, ?)", [
    bank.id,
    JSON.stringify(bank),
  ]);
}

export async function forgetBank(db: Db, id: string): Promise<void> {
  await run(db, "DELETE FROM spending WHERE bank_id = ?", [id]);
  await run(db, "DELETE FROM spending_banks WHERE id = ?", [id]);
}

export const getBudgets = async (db: Db) =>
  (await getSetting<Partial<Record<SpendingCategory, number>>>(db, SETTING.spendingBudgets)) ?? {};

/** What the owner said a merchant is, by its name in small letters. */
const getMerchants = async (db: Db) =>
  (await getSetting<Record<string, SpendingCategory>>(db, SETTING.spendingMerchants)) ?? {};

/** Sets what a category may come to in a month, or with 0 takes that away. */
export async function setBudget(db: Db, category: SpendingCategory, amount: number) {
  const { [category]: _, ...rest } = await getBudgets(db);
  const budgets = amount > 0 ? { ...rest, [category]: amount } : rest;
  await setSetting(db, SETTING.spendingBudgets, budgets);
}

/** Counts a merchant under another category, now and from here on. Gives back its name, if known. */
export async function setMerchant(
  db: Db,
  merchant: string,
  category: SpendingCategory,
): Promise<string[]> {
  const wanted = merchant.trim().toLowerCase();
  const rows = await all<{ name: string }>(
    db,
    "SELECT DISTINCT json_extract(spent, '$.merchant') AS name FROM spending",
  );
  const merchants = rows.map(({ name }) => name);
  // "Costco" is only that one, but "Trader" is Trader Joe's.
  const exact = merchants.filter((name) => name.toLowerCase() === wanted);
  const names = exact.length
    ? exact
    : merchants.filter((name) => name.toLowerCase().includes(wanted));
  if (!wanted || !names.length) return [];
  const known = await getMerchants(db);
  for (const name of names) known[name.toLowerCase()] = category;
  await setSetting(db, SETTING.spendingMerchants, known);
  return names;
}

/** Everything spent from one day to another, both included, the newest first. */
export async function entriesFrom(db: Db, from: string, to: string): Promise<SpendingEntry[]> {
  const merchants = await getMerchants(db);
  const rows = await all<{ id: string; date: string; spent: string }>(
    db,
    "SELECT id, date, spent FROM spending WHERE date >= ? AND date <= ? ORDER BY date DESC, id",
    [from, to],
  );
  const names = new Map<string, string>();
  const accounts = await all<{ id: string; name: string }>(
    db,
    "SELECT id, name FROM spending_accounts",
  );
  for (const { id, name } of accounts) names.set(id, name);
  return rows.map(({ id, date, spent }) => {
    const { accountId, ...entry } = JSON.parse(spent) as Spent;
    const category = merchants[entry.merchant.toLowerCase()] ?? entry.category;
    return { ...entry, id, date, category, account: names.get(accountId) ?? "" };
  });
}

/** Added up in cents, as fractions of a dollar don't add up exactly. */
const sum = (entries: { amount: number }[]) =>
  entries.reduce((cents, { amount }) => cents + Math.round(amount * 100), 0) / 100;

const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
/** "December 1 to 27", or "November 2026" for a whole month. */
function named(from: string, to: string, today: string): string {
  const [year, month, first] = from.split("-").map(Number) as [number, number, number];
  const [lastYear, lastMonth, last] = to.split("-").map(Number) as [number, number, number];
  const withYear = year === Number(today.slice(0, 4)) && year === lastYear ? "" : `, ${year}`;
  const start = `${MONTHS[month - 1]} ${first}`;
  if (from === to) return `${start}${withYear}`;
  const isWhole = first === 1 && day(to, 1).endsWith("-01");
  if (isWhole && from.slice(0, 7) === to.slice(0, 7)) return `${MONTHS[month - 1]} ${year}`;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${start} to ${last}${withYear}`;
  const end = `${MONTHS[lastMonth - 1]} ${last}`;
  return year === lastYear
    ? `${start} to ${end}${withYear}`
    : `${start}, ${year} to ${end}, ${lastYear}`;
}

/**
 * The days a time in words is about, and the ones before to compare with: a month so far with the
 * same days of the month before.
 */
export function daysOf(
  period: string,
  today: string,
): { from: string; to: string; before?: { from: string; to: string } } | undefined {
  const asked = period.trim().toLowerCase().replace(/\s+/g, "_");
  const monthOf = (month: string) => {
    const from = `${month}-01`;
    const to = day(`${day(from, 31).slice(0, 7)}-01`, -1);
    return { from, to };
  };
  const wholeMonth = (month: string) => {
    const { from, to } = monthOf(month);
    const last = monthOf(day(from, -1).slice(0, 7));
    if (today < from) return undefined;
    if (today >= to) return { from, to, before: last };
    // The month before can be shorter.
    const until = [`${last.from.slice(0, 7)}-${today.slice(8)}`, last.to].sort()[0]!;
    return { from, to: today, before: { from: last.from, to: until } };
  };
  const spell = (from: string, to: string) => {
    const length = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
    return { from, to, before: { from: day(from, -length), to: day(from, -1) } };
  };
  const thisMonth = today.slice(0, 7);
  // Weeks start on Sunday.
  const weekStart = day(today, -new Date(`${today}T12:00:00Z`).getUTCDay());
  if (asked === "this_month") return wholeMonth(thisMonth);
  if (asked === "last_month") return wholeMonth(day(`${thisMonth}-01`, -1).slice(0, 7));
  if (asked === "today") return { from: today, to: today };
  if (asked === "yesterday") return { from: day(today, -1), to: day(today, -1) };
  if (asked === "this_week") {
    return { from: weekStart, to: today, before: { from: day(weekStart, -7), to: day(today, -7) } };
  }
  if (asked === "last_week") return spell(day(weekStart, -7), day(weekStart, -1));
  if (asked === "this_year") return { from: `${today.slice(0, 4)}-01-01`, to: today };
  if (asked === "last_year") {
    const year = Number(today.slice(0, 4)) - 1;
    return { from: `${year}-01-01`, to: `${year}-12-31` };
  }
  const days = /^last_(\d{1,3})_days$/.exec(asked);
  if (days && Number(days[1]) > 0) return spell(day(today, 1 - Number(days[1])), today);
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(asked)) return wholeMonth(asked);
  const [, from, to] = /^(\d{4}-\d\d-\d\d)_to_(\d{4}-\d\d-\d\d)$/.exec(asked) ?? [];
  if (from && to && parseIsoDate(from) && parseIsoDate(to) && from <= to) return spell(from, to);
  return undefined;
}

/** What was spent in some days, of one category or at one merchant if asked. */
export async function reportOf(
  db: Db,
  asked: NonNullable<ReturnType<typeof daysOf>>,
  today: string,
  only: { category?: SpendingCategory; merchant?: string } = {},
): Promise<SpendingReport> {
  const merchant = only.merchant?.trim().toLowerCase();
  const wanted = (entry: SpendingEntry) =>
    (!only.category || entry.category === only.category) &&
    (!merchant || entry.merchant.toLowerCase().includes(merchant));
  const entries = (await entriesFrom(db, asked.from, asked.to)).filter(wanted);
  // Days from before the cards were connected would make it look as if nothing was spent.
  const oldest = (await one<{ date: string | null }>(db, "SELECT MIN(date) AS date FROM spending"))
    ?.date;
  const { before } = asked;
  const earlier =
    before && oldest && oldest <= before.from
      ? (await entriesFrom(db, before.from, before.to)).filter(wanted)
      : undefined;
  const budgets = await getBudgets(db);
  // A budget is for a month, so it says nothing about a week or a year.
  const isMonth = asked.from.endsWith("-01") && asked.from.slice(0, 7) === asked.to.slice(0, 7);
  const categories = SPENDING_CATEGORIES.flatMap((name) => {
    const mine = entries.filter((entry) => entry.category === name);
    const budget = isMonth && !merchant ? budgets[name] : undefined;
    if (!mine.length && (!budget || (only.category && only.category !== name))) return [];
    const last = earlier && sum(earlier.filter((entry) => entry.category === name));
    return [{ name, spent: sum(mine), before: last, budget }];
  }).sort((a, b) => b.spent - a.spent);

  const byMerchant = new Map<string, SpendingEntry[]>();
  for (const entry of entries) {
    byMerchant.set(entry.merchant, [...(byMerchant.get(entry.merchant) ?? []), entry]);
  }
  const merchants = [...byMerchant]
    .map(([name, list]) => ({ name, spent: sum(list), times: list.length }))
    .sort((a, b) => b.spent - a.spent)
    .slice(0, 8);

  const total = sum(entries);
  const period = named(asked.from, asked.to, today);
  const about = [
    only.category && ` on ${only.category.toLowerCase()}`,
    only.merchant && ` at ${merchants.length === 1 ? merchants[0]!.name : only.merchant}`,
  ]
    .filter(Boolean)
    .join("");
  const says = [
    entries.length
      ? `You spent ${dollars(total)}${about}, ${period}, in ${entries.length === 1 ? "1 purchase" : `${entries.length} purchases`}.`
      : `Nothing was spent${about}, ${period}.`,
  ];
  if (before && earlier) {
    const change = Math.round((total - sum(earlier)) * 100) / 100;
    const than = named(before.from, before.to, today);
    says.push(
      change === 0
        ? `That's the same as ${than}.`
        : `That's ${dollars(Math.abs(change))} ${change > 0 ? "more" : "less"} than ${than} (${dollars(sum(earlier))}).`,
    );
  }
  for (const { name, spent, budget } of categories) {
    if (!budget) continue;
    const left = Math.round((budget - spent) * 100) / 100;
    says.push(
      left >= 0
        ? `${dollars(left)} is left of your ${dollars(budget)} a month for ${name.toLowerCase()}.`
        : `You're ${dollars(-left)} over your ${dollars(budget)} a month for ${name.toLowerCase()}.`,
    );
  }
  return {
    period,
    total,
    ...(before && earlier
      ? { before: { period: named(before.from, before.to, today), total: sum(earlier) } }
      : {}),
    categories,
    merchants,
    entries: entries.slice(0, MOST_ENTRIES),
    count: entries.length,
    says: says.join(" "),
  };
}
