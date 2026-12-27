import type { SpendingAlert, SpendingEntry } from "@alfred/shared";
import { dayWords, listBills, nameKey } from "../bills/store";
import type { Db } from "../db/client";
import { watchState } from "../google/gmail/watch";
import { addDays, DAY_MS, isoDate, parseIsoDate } from "../lib/zoned-time";
import { todayIn } from "../manuals/upkeep";
import { sendPush } from "../push/push";
import { allReturns } from "../returns/store";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { dollars, entriesFrom, listBanks } from "./store";

type SavedAlerts = { told: string[]; dismissed: string[] };
const NOTHING: SavedAlerts = { told: [], dismissed: [] };

const HISTORY_DAYS = 760;
/** Two coffees at the same price are most likely two coffees. */
const LEAST_DOUBLE = 10;
const DOUBLE_DAYS = 30;
/** Shops say that a refund takes up to two weeks. */
const REFUND_DAYS = 14;
const REFUND_LOOK_DAYS = 90;
/** What comes round each month, and isn't a subscription. */
const NOT_SUBSCRIPTIONS = ["Loans", "Bills and utilities", "Taxes and giving", "Fees"];

const gap = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** Charges at one merchant for one amount on one card, the oldest first. */
function sameCharges(entries: SpendingEntry[]): SpendingEntry[][] {
  const groups = new Map<string, SpendingEntry[]>();
  for (const entry of entries) {
    if (entry.pending || entry.amount <= 0) continue;
    const key = `${nameKey(entry.merchant)} ${entry.account} ${entry.amount}`;
    groups.set(key, [entry, ...(groups.get(key) ?? [])]);
  }
  return [...groups.values()];
}

/** What's worth a look on the owner's cards, less what they've dismissed. */
export async function listAlerts(db: Db, today: string): Promise<SpendingAlert[]> {
  const ago = (days: number) => isoDate(addDays(parseIsoDate(today)!, -days));
  const entries = await entriesFrom(db, ago(HISTORY_DAYS), today);
  const refunds = entries.filter(({ amount }) => amount < 0);
  const alerts: SpendingAlert[] = [];

  for (const charges of sameCharges(entries)) {
    const pairs = charges.slice(1).map((later, i) => [charges[i]!, later] as const);
    const doubles = pairs.filter(([first, second]) => gap(first.date, second.date) <= 1);
    const [first, second] = doubles.at(-1) ?? [];
    // Someone who often buys the same twice does it on purpose.
    if (first && second && doubles.length < 3 && first.amount >= LEAST_DOUBLE) {
      const cameBack = refunds.some(
        ({ merchant, amount, date }) =>
          nameKey(merchant) === nameKey(first.merchant) &&
          amount === -first.amount &&
          date >= first.date,
      );
      if (second.date >= ago(DOUBLE_DAYS) && !cameBack) {
        const when =
          first.date === second.date
            ? `on ${dayWords(first.date)}`
            : `on ${dayWords(first.date)} and ${dayWords(second.date)}`;
        alerts.push({
          id: `double-${second.id}`,
          kind: "double",
          title: `${first.merchant} may have charged you twice`,
          says: `${dollars(first.amount)} ${when}, on ${first.account || "the same card"}.`,
        });
      }
    }
  }

  // Subscriptions that a bill's email already tells of are on the Bills page.
  const billed = (await listBills(db, today)).map(({ payee }) => nameKey(payee));
  const readsBills = (await watchState(db, SETTING.bills)).enabled;
  for (const charges of sameCharges(entries)) {
    const last = charges.at(-1)!;
    const key = nameKey(last.merchant);
    if (NOT_SUBSCRIPTIONS.includes(last.category)) continue;
    if (billed.some((name) => name && (key.includes(name) || name.includes(key)))) continue;
    const gaps = charges.slice(1).map((charge, i) => gap(charges[i]!.date, charge.date));
    const isMonthly =
      gaps.length >= 2 &&
      gaps.slice(-2).every((days) => days >= 26 && days <= 35) &&
      last.date >= ago(40);
    // The same price a year apart at a shop they often buy from is a coincidence.
    const timesThere = entries.filter(({ merchant }) => nameKey(merchant) === key).length;
    const isYearly =
      timesThere === charges.length &&
      gaps.length >= 1 &&
      gaps.at(-1)! >= 350 &&
      gaps.at(-1)! <= 380 &&
      last.date >= ago(380);
    if (!isMonthly && !isYearly) continue;
    alerts.push({
      id: `subscription-${key}-${last.amount}`,
      kind: "subscription",
      title: `${last.merchant} charges you every ${isMonthly ? "month" : "year"}`,
      says: `${dollars(last.amount)}, last on ${dayWords(last.date)}.${readsBills ? " No email of yours tells of it." : ""}`,
    });
  }

  for (const item of await allReturns(db)) {
    const { sentBackOn, price = "", store } = item;
    if (!sentBackOn || gap(sentBackOn, today) < REFUND_DAYS) continue;
    if (gap(sentBackOn, today) > REFUND_LOOK_DAYS) continue;
    const cost = price.includes("$") ? Number(price.replace(/[^\d.]/g, "")) : 0;
    const there = entries.filter(({ merchant }) => {
      const [a, b] = [nameKey(merchant), nameKey(store)];
      return a && b && (a.includes(b) || b.includes(a));
    });
    // Without a purchase there, it was paid some other way, and so is the refund.
    if (!there.some(({ amount }) => amount > 0)) continue;
    // Shops keep back the postage, so any refund of most of it counts.
    const came = there.some(
      ({ amount, date }) => amount < 0 && -amount >= cost * 0.5 && gap(sentBackOn, date) >= -3,
    );
    if (came) continue;
    alerts.push({
      id: `refund-${item.id}`,
      kind: "refund",
      title: `No refund from ${store} yet`,
      says: `${item.item}${cost ? `, ${price}` : ""}, went back on ${dayWords(sentBackOn)}. Ask ${store} about it.`,
    });
  }

  const { dismissed = [] } = (await getSetting<SavedAlerts>(db, SETTING.spendingAlerts)) ?? {};
  return alerts.filter(({ id }) => !dismissed.includes(id));
}

export async function dismissAlert(db: Db, id: string): Promise<void> {
  const saved = (await getSetting<SavedAlerts>(db, SETTING.spendingAlerts)) ?? NOTHING;
  await setSetting(db, SETTING.spendingAlerts, { ...saved, dismissed: [...saved.dismissed, id] });
}

/** Notifies the owner once of each, and of several at once in one go. */
export async function tellOfAlerts(db: Db): Promise<void> {
  // While a new bank's history comes in, its refunds may still be on their way.
  if ((await listBanks(db)).some((bank) => bank.isFilling)) return;
  const today = todayIn((await getSetting<string>(db, SETTING.spendingTimezone)) ?? "UTC");
  const saved = (await getSetting<SavedAlerts>(db, SETTING.spendingAlerts)) ?? NOTHING;
  const news = (await listAlerts(db, today)).filter(({ id }) => !saved.told.includes(id));
  const [first] = news;
  if (!first) return;
  const { sent } = await sendPush(db, {
    title: news.length === 1 ? first.title : `${news.length} things to look at on your cards`,
    body: news.length === 1 ? first.says : `${news.map(({ title }) => title).join(". ")}.`,
    url: "/settings/spending",
    tag: "spending-alerts",
  });
  if (!sent) return;
  const told = [...saved.told, ...news.map(({ id }) => id)].slice(-300);
  await setSetting(db, SETTING.spendingAlerts, { ...saved, told });
}
