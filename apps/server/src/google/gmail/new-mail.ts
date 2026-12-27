import type { MisreadKind } from "@alfred/shared";
import { generateText } from "ai";
import { type Db, one } from "../../db/client";
import { allMailClients, type MailClient } from "../../icloud/client";
import { localStamp, parseIsoDate } from "../../lib/zoned-time";
import { createChatModel, resolveDefaultModelId } from "../../models/registry";
import { googleErrorMessage } from "../client";
import { bodyText, type GmailMessage, header, timestampOf } from "./format";
import { isKnownNot, lessonsFor, withCorrection } from "./misread";
import { GMAIL } from "./tools";

const BODY_CHARS = 5000;
/** The first look for bills goes back months; more than this would keep the model busy all day. */
const MOST_EMAILS = 500;

export type NewMail = { client: MailClient; message: GmailMessage; key: string };

/**
 * The emails matching a search, in every account, that a feature hasn't read yet, in the order
 * they were sent. `table` holds the keys of the ones it has.
 */
export async function unreadMail(
  db: Db,
  table: "package_emails" | "trip_emails" | "bill_emails" | "return_emails" | "tax_emails",
  query: string,
): Promise<{ mail: NewMail[]; problems: string[] }> {
  const mail: NewMail[] = [];
  const problems: string[] = [];
  for (const client of await allMailClients()) {
    try {
      const ids: string[] = [];
      let pageToken: string | undefined;
      do {
        const page = await client.request<{ messages?: { id: string }[]; nextPageToken?: string }>(
          "GET",
          `${GMAIL}/messages`,
          { query: { q: query, maxResults: 100, ...(pageToken ? { pageToken } : {}) } },
        );
        ids.push(...(page.messages ?? []).map(({ id }) => id));
        pageToken = page.nextPageToken;
      } while (pageToken && ids.length < MOST_EMAILS);
      for (const id of ids) {
        const key = `${client.account.email} ${id}`;
        if (await one(db, `SELECT id FROM ${table} WHERE id = ?`, [key])) continue;
        const message = await client.request<GmailMessage>("GET", `${GMAIL}/messages/${id}`, {
          query: { format: "full" },
        });
        mail.push({ client, message, key });
      }
    } catch (error) {
      // The other accounts can still be read.
      problems.push(`${client.account.email}: ${googleErrorMessage(error)}`);
    }
  }
  mail.sort((a, b) => timestampOf(a.message).localeCompare(timestampOf(b.message)));
  return { mail, problems };
}

/**
 * Asks the default model to read something, and gives back the JSON it answers with. Undefined when
 * the answer can't be read or takes too long, so one odd email doesn't hold up the rest.
 */
export async function askForJson(prompt: string, system: string): Promise<unknown> {
  const modelId = await resolveDefaultModelId();
  if (!modelId) throw new Error("There's no model to read with. Check Ollama.");
  const timeout = AbortSignal.timeout(120_000);
  let said: string;
  try {
    ({ text: said } = await generateText({
      model: createChatModel(modelId),
      system,
      prompt,
      maxOutputTokens: 1500,
      providerOptions: { ollama: { think: false } },
      abortSignal: timeout,
    }));
  } catch {
    if (timeout.aborted) return undefined;
    throw new Error("The model couldn't be reached. Check that Ollama is running.");
  }
  try {
    return JSON.parse(said.slice(said.indexOf("{"), said.lastIndexOf("}") + 1));
  } catch {
    console.error("[alfred] couldn't read the model's answer about an email or event");
    return undefined;
  }
}

/**
 * Asks the default model about an email; see askForJson. With a `kind`, it's told what it got wrong
 * before. An email like one that the owner said isn't a bill or a tax form isn't read at all; a
 * shop's next order can still be about something else.
 */
export async function askAboutEmail(
  message: GmailMessage,
  timezone: string,
  system: string,
  kind?: MisreadKind,
): Promise<unknown> {
  if ((kind === "bill" || kind === "tax") && (await isKnownNot(kind, message))) return undefined;
  // Links are long, and say nothing to the model.
  const body = bodyText(message).replace(/https?:\/\/\S+/g, "");
  const email = `Sent: ${localStamp(timestampOf(message), timezone)}
From: ${header(message, "From")}
Subject: ${header(message, "Subject")}

${body.slice(0, BODY_CHARS)}`;
  if (!kind) return askForJson(email, system);
  return askForJson(
    await withCorrection(kind, message, email),
    `${system}${await lessonsFor(kind)}`,
  );
}

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";

/** A day the model read in an email, if the email has it. */
export function dayWritten(
  email: string,
  sentOn: string,
  value?: string | null,
): string | undefined {
  const [, year, month, day] = /^(\d{4})-(\d\d)-(\d\d)/.exec(value ?? "") ?? [];
  if (!day || !parseIsoDate(`${year}-${month}-${day}`)) return undefined;
  if (!new RegExp(`(^|\\D)0?${Number(day)}(\\D|$)`).test(email)) return undefined;
  // Where the email has a month beside that day, it has to be the same one.
  const months = [
    ...email.matchAll(new RegExp(`\\b(${MONTHS})[a-z]*\\.? 0?${Number(day)}\\b`, "gi")),
    ...email.matchAll(new RegExp(`\\b0?${Number(day)}(?:st|nd|rd|th)? (${MONTHS})`, "gi")),
  ].map(([, name]) => MONTHS.split("|").indexOf(name!.toLowerCase()) + 1);
  if (months.length && !months.includes(Number(month))) return undefined;
  // With no year in the email it's the first such day after it was sent, whatever the model says.
  if (email.includes(year!)) return `${year}-${month}-${day}`;
  const thisYear = `${sentOn.slice(0, 4)}-${month}-${day}`;
  return thisYear >= sentOn ? thisYear : `${Number(sentOn.slice(0, 4)) + 1}-${month}-${day}`;
}
