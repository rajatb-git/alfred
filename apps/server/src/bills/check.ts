import type { BillView } from "@alfred/shared";
import { z } from "zod";
import { type Db, run } from "../db/client";
import { googleErrorMessage } from "../google/client";
import { bodyText, header, timestampOf } from "../google/gmail/format";
import { askAboutEmail, type NewMail, unreadMail } from "../google/gmail/new-mail";
import { DAY_MS, isoDate, localParts, parseIsoDate } from "../lib/zoned-time";
import { sendPush } from "../push/push";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { type BillNews, getBill, keepBill, listBills, saveNews } from "./store";

export type BillSettings = {
  enabled: boolean;
  timezone: string;
  /** When it was switched on. Older emails fill the list but don't notify. */
  since: string;
  checkedAt: string | null;
  error: string | null;
};

const CHECK_EVERY_MS = 30 * 60_000;
/** Notifications about what's coming up wait for the morning. */
const NOTIFY_HOUR = 9;

const search = (newerThan: string, subjects: string[]) =>
  `newer_than:${newerThan} -in:sent -category:promotions {${subjects.map((word) => `subject:"${word}"`).join(" ")}}`;
// What comes once a year needs a longer look back.
const QUERIES = [
  search("400d", ["renew", "renews", "renewal", "renewed", "annual", "yearly", "membership"]),
  search("100d", [
    "bill",
    "statement",
    "invoice",
    "receipt",
    "payment",
    "autopay",
    "amount due",
    "past due",
    "subscription",
    "trial",
    "price change",
    "price increase",
    "new price",
    "our prices",
  ]),
];

const SYSTEM = `You read one email and list the bills and subscriptions it's about, for someone who keeps track of what they pay.
Answer with one JSON object and nothing else:
{"bills": [{"kind": "bill" | "subscription" | "other", "event": "due" | "paid" | "renews" | "trial" | "price" | "failed" | "cancelled", "payee": "...", "amount": 15.49, "minimum": 5.00, "currency": "USD", "date": "YYYY-MM-DD", "next": "YYYY-MM-DD", "every": "week" | "month" | "quarter" | "year", "autopay": true, "account": "1234"}]}
- kind is subscription for something that renews at a set price: streaming, software, a membership, a gym, cloud storage, news. It's bill for what's owed to a company: power, water, gas, phone, internet, rent, insurance, a credit card, a loan, tax, a doctor. It's other for a single purchase, an order, a ticket, a refund, a donation, money sent between people, wages, and adverts.
- event is what this email says: due when money is owed by a day; paid for a receipt or a payment that went through; renews when it will renew on a coming day; trial when a free trial ends on a coming day; price when the price will change; failed when a payment didn't go through or is past due; cancelled when it ended.
- payee is what they pay for. For a subscription it's the service, such as iCloud+ and not Apple, or Netflix. For a bill it's the company they owe.
- amount is the full amount owed or paid. For a credit card it's the statement balance, and minimum is the minimum payment. For price it's the new price.
- date is the day it's due, renews, or the new price starts. next is the day of the next payment, when a receipt gives it.
- every is how often it's charged, only when the email says so.
- autopay is true only when the email says it will be charged by itself.
- account is the last digits of the account, when the email gives them.
- Leave out anything the email doesn't say. Never make up an amount or a date. Answer {"bills": []} when there are none.`;

const text = z.string().trim().max(200).nullish();
const answerSchema = z.object({
  bills: z
    .array(
      z.object({
        kind: z.string(),
        event: z.enum(["due", "paid", "renews", "trial", "price", "failed", "cancelled"]),
        payee: z.string().trim().min(1).max(80),
        amount: z.union([z.number(), z.string()]).nullish(),
        minimum: z.union([z.number(), z.string()]).nullish(),
        currency: text,
        date: text,
        next: text,
        every: text,
        autopay: z.boolean().nullish().catch(undefined),
        account: z.union([z.number(), z.string()]).nullish(),
      }),
    )
    .max(12),
});

const SYMBOLS: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP", "₹": "INR" };
/** The words that show how often something is charged. */
const EVERY = {
  week: /\bweek/i,
  month: /\bmonth/i,
  quarter: /\bquarter/i,
  year: /\b(year|annual)/i,
};
const BY_ITSELF = /\b(auto-?\s?pay|auto-?renew|automatic|will be (charged|taken|billed|debited))/i;
const FULL_AMOUNT =
  /\b(?:statement balance|new balance|total (?:amount )?due|balance due)\W{0,5}[A-Z]{0,3}\s?[$€£₹]?\s?([\d,.]*\d)/i;

/** What an email says about bills, less what the model made up. */
export async function readEmail(
  { client, message }: NewMail,
  timezone: string,
): Promise<BillNews[]> {
  const answer = answerSchema.safeParse(await askAboutEmail(message, timezone, SYSTEM));
  if (!answer.success) return [];
  const from = header(message, "From");
  const email = `${from} ${header(message, "Subject")} ${bodyText(message)}`;
  const updatedAt = timestampOf(message);
  const sentOn = isoDate(localParts(Date.parse(updatedAt), timezone));
  // Every number in it, whether it's written 1,204.50 or 15,49.
  const numbers = new Set(
    (email.match(/\d[\d,. ]*\d|\d/g) ?? []).flatMap((found) => [
      Number(found.replace(/[, ]/g, "")),
      Number(found.replace(/[. ]/g, "").replace(",", ".")),
    ]),
  );
  const amountIn = (value?: string | number | null) => {
    const amount = Number(String(value ?? "").replace(/[^\d.]/g, ""));
    return amount > 0 && numbers.has(amount) ? amount : undefined;
  };
  const dayIn = (value?: string | null) => {
    const [, year, month, day] = /^(\d{4})-(\d\d)-(\d\d)/.exec(value ?? "") ?? [];
    if (!day || !parseIsoDate(`${year}-${month}-${day}`)) return undefined;
    if (!new RegExp(`(^|\\D)0?${Number(day)}(\\D|$)`).test(email)) return undefined;
    // With no year in the email it's the first such day after it was sent, whatever the model says.
    if (email.includes(year!)) return `${year}-${month}-${day}`;
    const thisYear = `${sentOn.slice(0, 4)}-${month}-${day}`;
    return thisYear >= sentOn ? thisYear : `${Number(sentOn.slice(0, 4)) + 1}-${month}-${day}`;
  };
  // The company's own part of the address: netflix.com for info@account.netflix.com.
  const host = /@([\w.-]+)/.exec(from)?.[1]?.toLowerCase() ?? "";
  const sender = /[^.]+\.(?:(?:co|com|org|gov|net)\.)?[^.]+$/.exec(host)?.[0] ?? host;

  return answer.data.bills.flatMap((found) => {
    if (found.kind !== "bill" && found.kind !== "subscription") return [];
    const written = found.currency?.toUpperCase() ?? "";
    const symbol = /[$€£₹]/.exec(found.currency ?? "") ?? /[$€£₹]/.exec(email);
    const currency = /^[A-Z]{3}$/.test(written) ? written : (SYMBOLS[symbol?.[0] ?? "$"] ?? "USD");
    const ref = String(found.account ?? "")
      .replace(/\D/g, "")
      .slice(-4);
    const date = dayIn(found.date);
    // Without the day, or an amount, these say nothing.
    if ((found.event === "renews" || found.event === "trial") && !date) return [];
    let amount = amountIn(found.amount);
    // Small models take a credit card's minimum payment for the bill.
    const isMinimum = new RegExp(`minimum[^\\n]{0,40}\\D${amount}(\\.0+)?\\b`, "i").test(email);
    if (amount !== undefined && (isMinimum || amount === amountIn(found.minimum))) {
      amount = amountIn(FULL_AMOUNT.exec(email)?.[1]?.replace(/,/g, ""));
    }
    if (["paid", "price"].includes(found.event) && amount === undefined) return [];
    const next = dayIn(found.next);
    const every = (Object.keys(EVERY) as (keyof typeof EVERY)[]).find((e) => e === found.every);
    return [
      {
        event: found.event,
        kind: found.kind,
        payee: found.payee,
        amount,
        currency,
        date,
        next: next && next > sentOn ? next : undefined,
        every: every && EVERY[every].test(email) ? every : undefined,
        // Made up, it would keep a bill from being told of.
        autopay: found.autopay && BY_ITSELF.test(email) ? true : undefined,
        // On a receipt it's the card that paid, which may be another one next time.
        ref: found.kind === "bill" && ref.length >= 3 && email.includes(ref) ? ref : undefined,
        sender,
        sentOn,
        updatedAt,
        account: client.account.email,
        threadId: message.threadId,
      },
    ];
  });
}

/** How many days ahead something is worth a notification; undefined when it needs nothing. */
function leadOf(bill: BillView): number | undefined {
  if (bill.trial) return 2;
  // Time to cancel before a whole year is paid.
  if (bill.kind === "subscription") return bill.every === "year" ? 7 : undefined;
  return bill.status === "due" && !bill.autopay ? 3 : undefined;
}

/** Notifies once of each bill that's nearly due, and of trials and yearly renewals. */
export async function tellOfDue(db: Db, timezone: string): Promise<void> {
  const now = localParts(Date.now(), timezone);
  if (now.hour < NOTIFY_HOUR) return;
  const today = isoDate(now);
  for (const view of await listBills(db, today)) {
    const lead = leadOf(view);
    if (lead === undefined || !view.due || view.told === view.due) continue;
    const days = Math.round((Date.parse(view.due) - Date.parse(today)) / DAY_MS);
    if (days < 0 || days > lead) continue;
    const bill = await getBill(db, view.id);
    if (bill) await keepBill(db, { ...bill, told: view.due });
    await sendPush(db, {
      title: `${view.payee} ${view.trial ? "trial ends soon" : view.kind === "bill" ? "is due soon" : "renews soon"}`,
      body: view.says,
      url: "/settings/bills",
      tag: view.id,
    });
  }
}

let looking: Promise<void> | undefined;

/** Reads the billing emails that came since the last look. One look at a time. */
export function checkBills(db: Db): Promise<void> {
  looking ??= (async () => {
    const settings = await getSetting<BillSettings>(db, SETTING.bills);
    if (!settings?.enabled) return;
    let error: string | null = null;
    try {
      const looks = [];
      for (const query of QUERIES) looks.push(await unreadMail(db, "bill_emails", query));
      const problems = [...new Set(looks.flatMap((look) => look.problems))];
      // An email can be in both, and they're read in the order they were sent.
      const mail = new Map(looks.flatMap((look) => look.mail).map((item) => [item.key, item]));
      const inOrder = [...mail.values()].sort((a, b) =>
        timestampOf(a.message).localeCompare(timestampOf(b.message)),
      );
      for (const item of inOrder) {
        // An email that couldn't be read, with Ollama off, is tried again at the next look.
        const found = await readEmail(item, settings.timezone);
        await run(db, "INSERT OR IGNORE INTO bill_emails (id) VALUES (?)", [item.key]);
        for (const news of found) {
          const worth = await saveNews(db, news);
          const isNew =
            news.updatedAt > settings.since && Date.parse(news.updatedAt) > Date.now() - 3 * DAY_MS;
          if (worth && isNew) {
            await sendPush(db, { title: worth.payee, body: worth.tell, url: "/settings/bills" });
          }
        }
      }
      if (problems.length) error = problems.join(" ");
      await tellOfDue(db, settings.timezone);
    } catch (problem) {
      error = googleErrorMessage(problem);
    }
    // Read again, as the owner may have switched it off meanwhile.
    const latest = (await getSetting<BillSettings>(db, SETTING.bills)) ?? settings;
    await setSetting(db, SETTING.bills, {
      ...latest,
      checkedAt: new Date().toISOString(),
      error,
    });
  })().finally(() => {
    looking = undefined;
  });
  return looking;
}

export function startBillChecks(db: Db): void {
  const check = () =>
    void checkBills(db).catch((error) =>
      console.error("[alfred] couldn't look for billing emails:", error),
    );
  setInterval(check, CHECK_EVERY_MS).unref();
  check();
}
