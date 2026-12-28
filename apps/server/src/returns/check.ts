import { z } from "zod";
import { type Db, run } from "../db/client";
import { bodyText, header, timestampOf } from "../google/gmail/format";
import { askAboutEmail, dayWritten, type NewMail, unreadMail } from "../google/gmail/new-mail";
import type { SavedWatch } from "../google/gmail/watch";
import { addDays, isoDate, localParts, parseIsoDate } from "../lib/zoned-time";
import { sendPush } from "../push/push";
import { keepReturn, listReturns, type ReturnNews, saveReturn } from "./store";

const NOTIFY_HOUR = 9;
const REMIND_DAYS = 3;

const SUBJECTS = "order ordered delivered shipped receipt purchase return returns refund".split(
  " ",
);
const QUERY = `newer_than:90d -in:sent -category:promotions {${SUBJECTS.map((word) => `subject:${word}`).join(" ")}}`;

const SYSTEM = `You read one email from a shop and say until when what was bought can be returned.
Answer with one JSON object and nothing else:
{"kind": "goods" | "returned" | "meal" | "ticket" | "other", "store": "...", "item": "...", "price": "$48.00", "order": "...", "returnBy": "YYYY-MM-DD", "returnDays": 30}
- kind is goods for things bought from a shop: clothes, electronics, something for the home. It's returned when the email says a return was started or received, or the money was refunded. It's meal for food from a restaurant or groceries, ticket for travel and events, and other for services, subscriptions, final sales and adverts.
- item is what was bought, in a few words, such as "Blue rain jacket". With several, name the first and say how many more.
- returnBy is the last day it can be returned, only when the email gives a day.
- returnDays is how many days there are to return it, only when the email gives a number of days for returns.
- Leave out anything the email doesn't say. Never use what you know about the shop.`;

const text = z.string().trim().max(120).nullish();
const answerSchema = z.object({
  kind: z.string(),
  store: z.string().trim().min(1).max(80),
  item: text,
  price: text,
  order: z.union([z.string(), z.number()]).nullish(),
  returnBy: text,
  returnDays: z.union([z.string(), z.number()]).nullish(),
});

/** What an email says about returning something, less what the model made up. */
export async function readReturn(
  { client, message }: NewMail,
  timezone: string,
): Promise<ReturnNews | undefined> {
  const subject = header(message, "Subject");
  const email = `${header(message, "From")} ${subject} ${bodyText(message)}`;
  // Most orders say nothing of returns, and then there's nothing for the model to read.
  const isAbout = /\b(return|refund|exchange)/i.test(email);
  const hasTime = /\d+[\s-]*days?\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\d[-/]\d/i;
  if (!isAbout || !(hasTime.test(email) || /return|refund/i.test(subject))) return undefined;

  const answer = answerSchema.safeParse(await askAboutEmail(message, timezone, SYSTEM, "return"));
  if (!answer.success) return undefined;
  const isReturned =
    answer.data.kind === "returned" || /\brefund|received your return/i.test(subject);
  if (!isReturned && answer.data.kind !== "goods") return undefined;
  const { store, item, price } = answer.data;
  const order = String(answer.data.order ?? "").replace(/^.*?([\w-]*\d[\w-]*)$/, "$1");
  const news = {
    store,
    item: item || undefined,
    price: price && email.includes(price.replace(/[^\d.,]/g, "")) ? price : undefined,
    order: order.length > 3 && email.includes(order) ? order : undefined,
    account: client.account.email,
    threadId: message.threadId,
  };
  const sentOn = isoDate(localParts(Date.parse(timestampOf(message)), timezone));
  if (isReturned) return { ...news, isReturned: true, sentBackOn: sentOn };

  const by = dayWritten(email, sentOn, answer.data.returnBy);
  // A delivery day is the one small models mistake it for, so the day has to be near "return".
  const day = by && Number(by.slice(8));
  const near = new RegExp(
    `(return|refund|exchange)[^\\n]{0,160}\\b0?${day}\\b|\\b0?${day}\\b[^\\n]{0,60}(return|refund|exchange)`,
    "i",
  );
  if (by && by >= sentOn && near.test(email)) return { ...news, by };
  if (!answer.data.returnDays) return undefined;
  // Members often get longer, so with several it's the shortest. Less than a week is how long a
  // refund takes.
  const days = email
    .split("\n")
    .filter((part) => /\b(return|exchange|refund)/i.test(part))
    .flatMap((part) => [...part.matchAll(/\b(\d{1,3})[\s-]*(?:calendar )?days?\b/gi)])
    .map(([, count]) => Number(count))
    .filter((count) => count >= 7 && count <= 400)
    .sort((x, y) => x - y)[0];
  if (!days) return undefined;
  return { ...news, by: isoDate(addDays(parseIsoDate(sentOn)!, days)), isEstimate: true };
}

/** Reminds once of each thing that can't go back much longer. */
export async function remindOfReturns(db: Db, timezone: string): Promise<void> {
  const now = localParts(Date.now(), timezone);
  if (now.hour < NOTIFY_HOUR) return;
  const today = isoDate(now);
  const soon = isoDate(addDays(now, REMIND_DAYS));
  for (const { says, ...item } of await listReturns(db, today)) {
    if (item.by > soon || item.told === item.by) continue;
    await keepReturn(db, { ...item, told: item.by });
    await sendPush(db, {
      title: `Last days to return ${item.item}`,
      body: `${item.store}. ${says}`,
      url: "/settings/returns",
      tag: item.id,
    });
  }
}

export async function lookForReturns(db: Db, { timezone }: SavedWatch): Promise<string[]> {
  const { mail, problems } = await unreadMail(db, "return_emails", QUERY);
  for (const item of mail) {
    // An email that couldn't be read, with Ollama off, is tried again at the next look.
    const news = await readReturn(item, timezone);
    await run(db, "INSERT OR IGNORE INTO return_emails (id) VALUES (?)", [item.key]);
    if (news) await saveReturn(db, news);
  }
  await remindOfReturns(db, timezone);
  return problems;
}
