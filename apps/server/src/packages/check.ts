import type { PackageRecord } from "@alfred/shared";
import { generateText } from "ai";
import { z } from "zod";
import { type Db, one, run } from "../db/client";
import { allGoogleClients, type GoogleClient, googleErrorMessage } from "../google/client";
import { bodyText, type GmailMessage, header, timestampOf } from "../google/gmail/format";
import { GMAIL } from "../google/gmail/tools";
import { isoDate, localParts, localStamp } from "../lib/zoned-time";
import { createChatModel, resolveDefaultModelId } from "../models/registry";
import { sendPush } from "../push/push";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { savePackage } from "./store";

export type PackageSettings = {
  enabled: boolean;
  timezone: string;
  /** When it was switched on. Older emails fill the list but don't notify. */
  since: string;
  checkedAt: string | null;
  error: string | null;
};

const CHECK_EVERY_MS = 30 * 60_000;
const BODY_CHARS = 5000;
const DAY_MS = 86_400_000;

const SUBJECTS = [
  "ordered",
  "order",
  "shipped",
  "shipping",
  "shipment",
  "dispatched",
  '"on its way"',
  '"on the way"',
  '"out for delivery"',
  "arriving",
  "arrives",
  "delivery",
  "delivered",
  "package",
  "parcel",
  "tracking",
];
const QUERY = `newer_than:14d -in:sent -category:promotions {${SUBJECTS.map((s) => `subject:${s}`).join(" ")}}`;

const SYSTEM = `You read one email and list the parcels it's about, for someone tracking what's on its way to them.
Answer with one JSON object and nothing else:
{"packages": [{"kind": "goods" | "meal" | "other", "sender": "...", "items": "...", "carrier": "...", "tracking": "...", "order": "...", "status": "ordered" | "shipped" | "out_for_delivery" | "delivered" | "delayed", "expected": "YYYY-MM-DD"}]}
- Only things a carrier or the shop brings to their door. Answer {"packages": []} for anything else: restaurants, groceries, tickets, downloads, bills, returns, refunds, adverts and requests for a review.
- kind is goods for anything sent in a box or envelope, pet food and coffee beans too. It's meal for a restaurant or a grocery run, and other for the rest.
- sender is the shop it was bought from, not the carrier. items is what's in it, in a few words.
- status is what this email says has happened. "Arrives today" is out_for_delivery; arriving on a later day is shipped.
- expected is the day it should arrive. Work out "today" and "tomorrow" from when the email was sent.
- tracking is the carrier's number and order is the shop's, as the email writes them.
- Leave out anything the email doesn't say. Never make up a number or a date.`;

const text = z.string().trim().nullish();
const answerSchema = z.object({
  packages: z
    .array(
      z.object({
        kind: z.string(),
        sender: z.string().trim().min(1).max(100),
        items: text,
        carrier: text,
        tracking: text,
        order: text,
        status: z.enum(["ordered", "shipped", "out_for_delivery", "delivered", "delayed"]),
        expected: text,
      }),
    )
    .max(10),
});

/** Asks the default model which parcels an email is about. */
async function readEmail(
  client: GoogleClient,
  message: GmailMessage,
  timezone: string,
): Promise<Omit<PackageRecord, "id">[]> {
  const modelId = await resolveDefaultModelId();
  if (!modelId) throw new Error("There's no model to read shipping emails with. Check Ollama.");
  // Tracking links are long, and say nothing to the model.
  const body = bodyText(message).replace(/https?:\/\/\S+/g, "");
  const updatedAt = timestampOf(message);
  const timeout = AbortSignal.timeout(120_000);
  let said: string;
  try {
    ({ text: said } = await generateText({
      model: createChatModel(modelId),
      system: SYSTEM,
      prompt: `Sent: ${localStamp(updatedAt, timezone)}
From: ${header(message, "From")}
Subject: ${header(message, "Subject")}

${body.slice(0, BODY_CHARS)}`,
      maxOutputTokens: 1500,
      providerOptions: { ollama: { think: false } },
      abortSignal: timeout,
    }));
  } catch {
    // One email the model can't finish is passed over, so it doesn't hold up the rest.
    if (timeout.aborted) return [];
    throw new Error("The model couldn't be reached. Check that Ollama is running.");
  }
  let answer: z.infer<typeof answerSchema>;
  try {
    answer = answerSchema.parse(
      JSON.parse(said.slice(said.indexOf("{"), said.lastIndexOf("}") + 1)),
    );
  } catch {
    console.error("[alfred] couldn't read the model's answer about a shipping email");
    return [];
  }
  // Small models fill gaps with made-up numbers, or words such as "Track package" and "N/A".
  const letters = (value: string) => value.replace(/[^a-z0-9]/gi, "").toLowerCase();
  const email = letters(`${header(message, "Subject")} ${bodyText(message)}`);
  const number = (value?: string | null) => {
    const found = value?.replace(/^.*(order|tracking|number|#)\W*/i, "").trim();
    const digits = found?.replace(/\D/g, "").length ?? 0;
    return found && digits > 3 && email.includes(letters(found)) ? found : undefined;
  };
  const words = (value?: string | null) =>
    value && !/^(n\/a|none|null|unknown|(your )?(package|parcel|order|items?))$/i.test(value)
      ? value
      : undefined;
  // Nor a day, when the email doesn't mention any.
  const namesADay =
    /\b(today|tonight|tomorrow|(mon|tues|wednes|thurs|fri|satur|sun)day|(mon|tue|wed|thu|fri|sat|sun)|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d|\d{1,2}[/.-]\d{1,2})\b/i.test(
      `${header(message, "Subject")} ${body}`,
    );
  const { year, month, day } = localParts(Date.parse(updatedAt), timezone);
  const sentOn = isoDate({ year, month, day });
  return answer.packages
    .filter((found) => found.kind === "goods")
    .map((found) => {
      const order = number(found.order);
      const tracking = number(found.tracking);
      const expected =
        namesADay && /^\d{4}-\d\d-\d\d$/.test(found.expected ?? "") ? found.expected! : undefined;
      const later = found.status === "out_for_delivery" && expected && expected > sentOn;
      return {
        sender: found.sender,
        items: words(found.items),
        carrier: words(found.carrier),
        tracking: tracking === order ? undefined : tracking,
        order,
        status: later ? "shipped" : found.status,
        expected,
        updatedAt,
        account: client.account.email,
        threadId: message.threadId,
      };
    });
}

async function lookThroughMail(db: Db, settings: PackageSettings): Promise<void> {
  const unread: { client: GoogleClient; message: GmailMessage; key: string }[] = [];
  const problems: string[] = [];
  for (const client of await allGoogleClients()) {
    try {
      const list = await client.request<{ messages?: { id: string }[] }>(
        "GET",
        `${GMAIL}/messages`,
        { query: { q: QUERY, maxResults: 100 } },
      );
      for (const { id } of list.messages ?? []) {
        const key = `${client.account.email} ${id}`;
        if (await one(db, "SELECT id FROM package_emails WHERE id = ?", [key])) continue;
        const message = await client.request<GmailMessage>("GET", `${GMAIL}/messages/${id}`, {
          query: { format: "full" },
        });
        unread.push({ client, message, key });
      }
    } catch (error) {
      // The other accounts can still be read.
      problems.push(`${client.account.email}: ${googleErrorMessage(error)}`);
    }
  }
  // In the order they were sent, so the newest one decides.
  unread.sort((a, b) => timestampOf(a.message).localeCompare(timestampOf(b.message)));
  for (const { client, message, key } of unread) {
    // An email that couldn't be read, with Ollama off, is tried again at the next look.
    const parcels = await readEmail(client, message, settings.timezone);
    await run(db, "INSERT OR IGNORE INTO package_emails (id) VALUES (?)", [key]);
    for (const parcel of parcels) {
      const { delivered } = await savePackage(db, parcel);
      const isNews =
        parcel.updatedAt > settings.since && Date.parse(parcel.updatedAt) > Date.now() - DAY_MS;
      if (delivered && isNews) {
        await sendPush(db, {
          title: "Package delivered",
          body: parcel.items ? `${parcel.sender}: ${parcel.items}` : `From ${parcel.sender}`,
          url: "/settings/packages",
        });
      }
    }
  }
  if (problems.length) throw new Error(problems.join(" "));
}

let looking: Promise<void> | undefined;

/** Reads the shipping emails that came since the last look. One look at a time. */
export function checkPackages(db: Db): Promise<void> {
  looking ??= (async () => {
    const settings = await getSetting<PackageSettings>(db, SETTING.packages);
    if (!settings?.enabled) return;
    let error: string | null = null;
    try {
      await lookThroughMail(db, settings);
    } catch (problem) {
      error = googleErrorMessage(problem);
    }
    // Read again, as the owner may have switched it off meanwhile.
    const latest = (await getSetting<PackageSettings>(db, SETTING.packages)) ?? settings;
    await setSetting(db, SETTING.packages, {
      ...latest,
      checkedAt: new Date().toISOString(),
      error,
    });
  })().finally(() => {
    looking = undefined;
  });
  return looking;
}

export function startPackageChecks(db: Db): void {
  const check = () =>
    void checkPackages(db).catch((error) =>
      console.error("[alfred] couldn't look for shipping emails:", error),
    );
  setInterval(check, CHECK_EVERY_MS).unref();
  check();
}
