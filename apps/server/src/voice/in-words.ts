import { TOOL } from "@alfred/shared";
import type { UIMessage } from "ai";
import type { GcalEvent } from "../google/calendar/format";
import { eventUrl } from "../google/calendar/tools";
import { getGoogleClient } from "../google/client";
import { type GmailMessage, header } from "../google/gmail/format";
import { GMAIL, recipientsOf, replyContext } from "../google/gmail/tools";
import { parseWhen } from "../lib/zoned-time";
import { pushText } from "../schedules/run";

/** The parts of the inputs that are said. */
export type SpokenInput = {
  account?: string;
  to?: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  subject?: string;
  body?: string;
  threadId?: string;
  replyAll?: boolean;
  messageIds?: string[];
  eventId?: string;
  calendarId?: string;
  summary?: string;
  start?: string;
  end?: string;
  location?: string;
  description?: string;
  attendees?: string[];
};

/** A long email is cut off here: nobody can follow more by ear. */
const SPOKEN_EMAIL = 600;

const plain = (markdown: string) =>
  pushText({ parts: [{ type: "text", text: markdown }] } as UIMessage, SPOKEN_EMAIL);
const names = (people: string[]) => people.join(" and ").replace(/["<>]/g, "");

function whenIn(text: string, timeZone: string): string {
  const { ms, date } = parseWhen(text, timeZone);
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(date ? {} : { hour: "numeric", minute: "2-digit" }),
    timeZone,
  }).format(ms);
}

async function eventInWords(input: SpokenInput, timeZone: string): Promise<string> {
  const client = await getGoogleClient(input.account);
  const url = eventUrl(input.calendarId ?? "primary", input.eventId ?? "");
  const { summary, start, recurrence } = await client.request<GcalEvent>("GET", url);
  const when = whenIn(start?.dateTime ?? start?.date ?? "", timeZone);
  return `${summary || "An event without a title"}, ${when}${recurrence ? ", and every time it repeats" : ""}`;
}

/** What would change, said before Alfred asks whether he should. Empty for anything else. */
export async function inWords(tool: string, input: SpokenInput, timeZone: string): Promise<string> {
  if (tool === TOOL.gmailSend) {
    const who = await recipientsOf({ to: input.to ?? [], cc: input.cc, bcc: input.bcc });
    if ("problem" in who) return "";
    const people = names([...who.to, ...who.cc, ...who.bcc]);
    const subject = input.subject ? `The subject: ${input.subject}. ` : "";
    return `This email goes to ${people}. ${subject}It says: ${plain(input.body ?? "")} `;
  }
  if (tool === TOOL.gmailReply) {
    const client = await getGoogleClient(input.account);
    const { to, cc } = await replyContext(client, input.threadId ?? "", Boolean(input.replyAll));
    return `This reply goes to ${names([...to, ...cc])}. It says: ${plain(input.body ?? "")} `;
  }
  if (tool === TOOL.gmailModify) {
    const [first = "", ...others] = input.messageIds ?? [];
    const client = await getGoogleClient(input.account);
    const email = await client.request<GmailMessage>("GET", `${GMAIL}/messages/${first}`, {
      query: { format: "metadata", metadataHeaders: ["From", "Subject"] },
    });
    const which = `${header(email, "Subject") || "without a subject"}, from ${names([header(email, "From")])}`;
    return others.length
      ? `${others.length + 1} emails. The first is ${which}. `
      : `The email ${which}. `;
  }
  if (tool === TOOL.calendarCreateEvent) {
    const until = input.end ? ` until ${whenIn(input.end, timeZone)}` : "";
    const place = input.location ? ` at ${input.location}` : "";
    const guests = input.attendees?.length ? ` It invites ${names(input.attendees)}.` : "";
    return `${input.summary}, ${whenIn(input.start ?? "", timeZone)}${until}${place}.${guests} `;
  }
  if (tool === TOOL.calendarUpdateEvent) {
    const changes = [
      input.summary && `called ${input.summary}`,
      input.start && `moved to ${whenIn(input.start, timeZone)}`,
      input.end && `until ${whenIn(input.end, timeZone)}`,
      input.location && `at ${input.location}`,
      input.attendees && `with ${names(input.attendees) || "no guests"}`,
      input.description !== undefined && "with new notes",
    ].filter(Boolean);
    return `${await eventInWords(input, timeZone)}. It would be ${changes.join(", ")}. `;
  }
  if (tool === TOOL.calendarDeleteEvent || tool === TOOL.calendarRespond) {
    return `${await eventInWords(input, timeZone)}. `;
  }
  return "";
}
