import type { BillRecord, BillView } from "@alfred/shared";
import { all, type Db, one, run } from "../db/client";
import { newId } from "../lib/ids";
import { addUnits, DAY_MS, isoDate, parseIsoDate } from "../lib/zoned-time";

/** What one email says about a bill or a subscription. */
export type BillNews = Pick<
  BillRecord,
  "payee" | "kind" | "ref" | "amount" | "currency" | "every" | "autopay" | "sender"
> & {
  event: "due" | "paid" | "renews" | "trial" | "price" | "failed" | "cancelled";
  /** The day it's due, renews or a new price starts. */
  date?: string;
  /** The day of the next payment, when a receipt gives it. */
  next?: string;
  /** The day the email was sent, where the owner is. */
  sentOn: string;
  updatedAt: string;
  account: string;
  threadId: string;
};

type Every = NonNullable<BillRecord["every"]>;
const MONTHS = { month: 1, quarter: 3, year: 12 };
/** Tax and exchange rates move a price a little, and far more is another plan: between is a rise. */
const isRise = (from: number, to: number) => to > from * 1.02 && to < from * 1.6;

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

const after = (day: string, every: Every) => {
  const date = parseIsoDate(day)!;
  return isoDate(
    every === "week" ? addUnits(date, 1, "week") : addUnits(date, MONTHS[every], "month"),
  );
};

export const money = (amount: number, currency: string) =>
  amount.toLocaleString("en-US", { style: "currency", currency });

export const allBills = async (db: Db): Promise<BillRecord[]> =>
  (await all<{ bill: string }>(db, "SELECT bill FROM bills")).map(({ bill }) => JSON.parse(bill));

export const keepBill = (db: Db, bill: BillRecord) =>
  run(db, "INSERT OR REPLACE INTO bills (id, bill) VALUES (?, ?)", [bill.id, JSON.stringify(bill)]);

/** The owner paid it, whatever its emails say. */
export const markPaid = (db: Db, bill: BillRecord, today: string) =>
  keepBill(db, {
    ...bill,
    status: "paid",
    paidOn: today,
    due: bill.kind === "bill" ? undefined : bill.due,
    beforePaid: bill.beforePaid ?? { status: bill.status, due: bill.due, paidOn: bill.paidOn },
  });

export const undoPaid = (db: Db, bill: BillRecord) =>
  keepBill(db, { ...bill, paidOn: undefined, ...bill.beforePaid, beforePaid: undefined });

export async function getBill(db: Db, id: string): Promise<BillRecord | undefined> {
  const row = await one<{ bill: string }>(db, "SELECT bill FROM bills WHERE id = ?", [id]);
  return row ? JSON.parse(row.bill) : undefined;
}

/** Companies write their name in several ways: Netflix, Netflix.com and Netflix, Inc. */
export const nameKey = (payee: string) =>
  payee
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|limited|corp|co|company|com|usa)\b/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Adds what an email says to the bill it's about, or starts a new one. Emails come in the order
 * they were sent. Gives back what's worth telling the owner, if anything.
 */
export async function saveNews(
  db: Db,
  news: BillNews,
): Promise<{ payee: string; tell: string } | undefined> {
  const known = (await allBills(db)).find(
    (bill) =>
      nameKey(bill.payee) === nameKey(news.payee) &&
      bill.currency === news.currency &&
      !(bill.ref && news.ref && bill.ref !== news.ref),
  );
  // "Your payment failed" is what scams write, so it only counts from an address that's known.
  if (news.event === "failed" && known?.sender !== news.sender) return undefined;
  const { event, date, next, sentOn, ...said } = news;
  const given = Object.fromEntries(Object.entries(said).filter(([, value]) => value !== undefined));
  const bill: BillRecord = {
    ...(known ?? { id: newId("bill", 8), status: "paid", payments: 0 }),
    ...given,
  } as BillRecord;
  // A company's name stays as it was first written, and a new price isn't today's.
  if (known) bill.payee = known.payee;
  if (event === "price") bill.amount = known?.amount;
  bill.isFirst = !known;
  // What the email says counts from here, so there's nothing to go back to.
  bill.beforePaid = undefined;

  let tell: string | undefined;
  const isDearer =
    bill.kind === "subscription" &&
    known?.amount !== undefined &&
    !known.trial &&
    news.amount !== undefined &&
    isRise(known.amount, news.amount);
  if (isDearer && event !== "price") {
    bill.was = { amount: known!.amount!, until: sentOn };
    // One that was announced has been told already.
    if (known!.next?.amount !== news.amount) {
      tell = `It went up from ${money(known!.amount!, bill.currency)} to ${money(news.amount!, bill.currency)}.`;
    }
    bill.next = undefined;
  }

  if (event === "due") {
    bill.status = "due";
    bill.due = date;
  } else if (event === "paid") {
    if (bill.kind === "subscription" && !bill.every && (next || known?.paidOn)) {
      // When no email says how often it comes round, two payments show it.
      const gap = next ? daysBetween(sentOn, next) : daysBetween(known!.paidOn!, sentOn);
      if (gap >= 6 && gap <= 8) bill.every = "week";
      else if (gap >= 26 && gap <= 35) bill.every = "month";
      else if (gap >= 85 && gap <= 97) bill.every = "quarter";
      else if (gap >= 350 && gap <= 380) bill.every = "year";
    }
    bill.status = "paid";
    bill.paidOn = sentOn;
    bill.payments += 1;
    bill.trial = undefined;
    const comesRound = bill.kind === "subscription" && bill.every;
    bill.due = next ?? (comesRound ? after(sentOn, comesRound) : undefined);
  } else if (event === "renews" || event === "trial") {
    bill.status = "paid";
    bill.due = date;
    bill.trial = event === "trial" || undefined;
  } else if (event === "price" && news.amount !== undefined) {
    if (known?.amount === undefined || news.amount > known.amount) {
      bill.next = { amount: news.amount, from: date };
      const now = known?.amount ? `, from ${money(known.amount, bill.currency)}` : "";
      tell = `It goes up to ${money(news.amount, bill.currency)}${now}${date ? ` on ${dayWords(date)}` : ""}.`;
    }
  } else if (event === "failed") {
    bill.status = "failed";
    tell = "A payment didn't go through. Check it on their own site, not from a link in an email.";
  } else if (event === "cancelled") {
    bill.status = "cancelled";
    bill.due = undefined;
    bill.next = undefined;
  }
  await keepBill(db, bill);
  return tell && !bill.hidden ? { payee: bill.payee, tell } : undefined;
}

export const dayWords = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });

export function inDays(day: string, today: string): string {
  const days = daysBetween(today, day);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

/** Its day has passed, and it pays itself. Many send no email about that, only when it fails. */
const wasCharged = ({ kind, status, autopay, due }: BillRecord, today: string) =>
  kind === "bill" && status === "due" && Boolean(autopay && due && due < today);

/** A bill in one sentence. */
function sentence(bill: BillRecord, today: string): string {
  const { amount, currency, every, due, status, paidOn, was, next } = bill;
  const cost = amount === undefined ? "an amount the email doesn't give" : money(amount, currency);
  const words: string[] = [];
  const when = due && `${dayWords(due)} (${inDays(due, today)})`;
  if (status === "cancelled") return "Cancelled.";
  if (bill.kind === "subscription") {
    words.push(`${cost}${every ? ` every ${every}` : ""}`);
    if (when) words.push(bill.trial ? `free trial ends ${when}` : `renews ${when}`);
  } else if (wasCharged(bill, today)) {
    words.push(`${cost}, which was to be paid by itself on ${dayWords(due!)}`);
  } else if (status === "due") {
    words.push(`${cost} due${when ? ` ${when}` : ", with no day given"}`);
    if (bill.autopay) words.push("paid by itself");
    // Made-up invoices are a common scam.
    if (bill.isFirst) words.push(`the first from them, sent from ${bill.sender}`);
  } else words.push(`${cost} paid${paidOn ? ` ${dayWords(paidOn)}` : ""}`);
  if (status === "failed") words.unshift("The last payment failed");
  if (was) words.push(`up from ${money(was.amount, currency)} since ${dayWords(was.until)}`);
  if (next) {
    words.push(
      `goes up to ${money(next.amount, currency)}${next.from ? ` on ${dayWords(next.from)}` : ""}`,
    );
  }
  return `${words.join(", ")}.`;
}

/** What's owed and what renews, the most pressing first. Old and removed ones are left out. */
export async function listBills(db: Db, today: string): Promise<BillView[]> {
  const age = (bill: BillRecord) => daysBetween(bill.updatedAt.slice(0, 10), today);
  const shown = (await allBills(db)).filter((bill) => {
    if (bill.hidden) return false;
    if (bill.status === "cancelled") return age(bill) <= 30;
    if (bill.kind === "subscription") {
      // One payment that nothing says will come round is most likely a purchase.
      if (!bill.every && !bill.due && bill.payments < 2 && !bill.next) return false;
      return age(bill) <= (bill.every === "year" ? 400 : 100);
    }
    if (bill.status === "due")
      return bill.due ? daysBetween(bill.due, today) <= 14 : age(bill) <= 30;
    return age(bill) <= 40;
  });
  return shown
    .map((bill) => {
      // How it stood before would only confuse the model.
      const view = { ...bill, beforePaid: undefined };
      // Not every renewal sends an email.
      while (view.kind === "subscription" && view.every && view.due && view.due < today) {
        view.due = after(view.due, view.every);
      }
      const says = sentence(view, today);
      if (!wasCharged(view, today)) return { ...view, says };
      return { ...view, status: "paid" as const, paidOn: view.due, due: undefined, says };
    })
    .sort((a, b) => {
      const rank = ({ status }: BillRecord) =>
        status === "failed" ? 0 : status === "cancelled" ? 2 : 1;
      return rank(a) - rank(b) || (a.due ?? "9999").localeCompare(b.due ?? "9999");
    });
}

/** What the subscriptions come to in a month, each currency on its own. */
export function totalOf(bills: BillRecord[]): string | undefined {
  const active = bills.filter(
    (bill) =>
      bill.kind === "subscription" &&
      bill.status !== "cancelled" &&
      !bill.trial &&
      bill.every &&
      bill.amount !== undefined,
  );
  if (!active.length) return undefined;
  const sums = new Map<string, number>();
  for (const { amount, every, currency } of active) {
    const perMonth = every === "week" ? (amount! * 52) / 12 : amount! / MONTHS[every as "month"];
    sums.set(currency, (sums.get(currency) ?? 0) + perMonth);
  }
  const total = [...sums].map(([currency, sum]) => money(sum, currency)).join(" and ");
  return `${total} a month for ${active.length} ${active.length === 1 ? "subscription" : "subscriptions"}`;
}
