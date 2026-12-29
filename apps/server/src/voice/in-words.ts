import { type ReminderResult, repeatWords, TOOL } from "@alfred/shared";
import type { UIMessage } from "ai";
import type { GcalEvent } from "../google/calendar/format";
import { eventUrl } from "../google/calendar/tools";
import { getGoogleClient } from "../google/client";
import { type GmailMessage, header } from "../google/gmail/format";
import { GMAIL, recipientsOf, replyContext } from "../google/gmail/tools";
import { TASKS } from "../google/tasks/tools";
import { forTheEar } from "../lib/for-the-ear";
import { DAY_MS, isoDate, localParts, parseWhen } from "../lib/zoned-time";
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
  notifyAttendees?: boolean;
  taskId?: string;
  listId?: string;
};

/** A long email is cut off about here: nobody can follow more by ear. */
const SPOKEN_EMAIL = 600;

function emailInWords(markdown: string): string {
  const message = { parts: [{ type: "text", text: markdown }] } as UIMessage;
  const all = pushText(message, Number.POSITIVE_INFINITY);
  if (all.length <= SPOKEN_EMAIL) return forTheEar(all);
  const start = all.slice(0, SPOKEN_EMAIL).replace(/\s+\S*$/, "");
  const left = all.slice(start.length).trim().split(/\s+/).length;
  return `${forTheEar(start)} And ${left} more words, which are in the chat.`;
}

/** People as they're said. One found in the contacts goes by name, and an address stays one. */
const names = (people: string[], given: string | string[] = []) =>
  people
    .map((who) => {
      const [, name, address] = /^"?(.*?)"? <(.*)>$/.exec(who) ?? [];
      if (!name) return who;
      const wasGiven = [given].flat().some((one) => one.includes(address!));
      return wasGiven ? `${name} ${address}` : name;
    })
    .join(" and ");

function whenIn(text: string, timeZone: string, isSameDay = false): string {
  const { ms, date } = parseWhen(text, timeZone);
  // The year is only said when it isn't the coming one, which may be a mistake.
  const isOdd = ms < Date.now() - DAY_MS || ms > Date.now() + 300 * DAY_MS;
  return new Intl.DateTimeFormat("en-US", {
    ...(isSameDay ? {} : { weekday: "long", month: "long", day: "numeric" }),
    ...(isOdd && !isSameDay ? { year: "numeric" } : {}),
    ...(date ? {} : { hour: "numeric", minute: "2-digit" }),
    timeZone,
  }).format(ms);
}

/** What a reminder really is, as it's stored: a small model says the time that was meant. */
export function reminderInWords(
  { reminder, doubt, warning }: ReminderResult,
  timeZone: string,
): string {
  const { text, nextAt } = reminder!;
  const dayOf = (ms: number) => Date.parse(isoDate(localParts(ms, timeZone)));
  const daysOn = Math.round((dayOf(Date.parse(nextAt)) - dayOf(Date.now())) / DAY_MS);
  const time = whenIn(nextAt, timeZone, daysOn < 2);
  const when = daysOn === 0 ? `today at ${time}` : daysOn === 1 ? `tomorrow at ${time}` : time;
  const said = `I'll remind you ${when}${repeatWords(reminder!)}: ${text.replace(/[.!]$/, "")}.`;
  return [said, warning, doubt && "Is that right?"].filter(Boolean).join(" ");
}

/** Its end, with the day only when that's another one. */
const untilWhen = (start: string | undefined, end: string, timeZone: string) =>
  `until ${whenIn(end, timeZone, end.includes("T") && start?.slice(0, 10) === end.slice(0, 10))}`;

/** The street is enough: "Thai Orchid, 1423 N Clark St", without the city, code and country. */
const placeInWords = (location: string) => location.split(",").slice(0, 2).join(",");

async function eventInWords(input: SpokenInput, timeZone: string) {
  const client = await getGoogleClient(input.account);
  const url = eventUrl(input.calendarId ?? "primary", input.eventId ?? "");
  const event = await client.request<GcalEvent>("GET", url);
  const { summary, start, recurrence } = event;
  const when = whenIn(start?.dateTime ?? start?.date ?? "", timeZone);
  const guests = (event.attendees ?? []).filter((guest) => !guest.self && !guest.resource).length;
  return {
    what: `${summary || "An event without a title"}, ${when}${recurrence ? ", and every time it repeats" : ""}.`,
    // Google emails them unless it's told not to.
    told:
      guests && input.notifyAttendees !== false
        ? ` ${guests === 1 ? "Its guest gets" : `Its ${guests} guests get`} an email about it.`
        : "",
  };
}

/** What would change, said before Alfred asks whether he should. Empty for anything else. */
export async function inWords(tool: string, input: SpokenInput, timeZone: string): Promise<string> {
  if (tool === TOOL.gmailSend) {
    const who = await recipientsOf({ to: input.to ?? [], cc: input.cc, bcc: input.bcc });
    if ("problem" in who) return "";
    const given = [input.to ?? [], input.cc ?? [], input.bcc ?? []].flat();
    const subject = input.subject ? `The subject: ${forTheEar(input.subject)} ` : "";
    return `This email goes to ${names([...who.to, ...who.cc, ...who.bcc], given)}. ${subject}It says: ${emailInWords(input.body ?? "")} `;
  }
  if (tool === TOOL.gmailReply) {
    const client = await getGoogleClient(input.account);
    const { to, cc } = await replyContext(client, input.threadId ?? "", Boolean(input.replyAll));
    return `This reply goes to ${names([...to, ...cc])}. It says: ${emailInWords(input.body ?? "")} `;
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
  if (tool === TOOL.tasksDelete) {
    const client = await getGoogleClient(input.account);
    const url = `${TASKS}/lists/${encodeURIComponent(input.listId ?? "")}/tasks/${encodeURIComponent(input.taskId ?? "")}`;
    const { title } = await client.request<{ title?: string }>("GET", url);
    return `The to-do ${forTheEar(title || "without a title")} `;
  }
  if (tool === TOOL.calendarCreateEvent) {
    const { start = "", end, location, attendees } = input;
    const until = end ? ` ${untilWhen(start, end, timeZone)}` : "";
    const place = location ? ` at ${placeInWords(location)}` : "";
    const guests = attendees?.length ? ` It invites ${names(attendees)}.` : "";
    return `${input.summary}, ${whenIn(start, timeZone)}${until}${place}.${guests} `;
  }
  if (tool === TOOL.calendarUpdateEvent) {
    const { what, told } = await eventInWords(input, timeZone);
    const changes = [
      input.summary && `called ${input.summary}`,
      input.start && `moved to ${whenIn(input.start, timeZone)}`,
      input.end && untilWhen(input.start, input.end, timeZone),
      input.location && `at ${placeInWords(input.location)}`,
      input.attendees && `with ${names(input.attendees) || "no guests"}`,
      input.description !== undefined && "with new notes",
    ].filter(Boolean);
    return `${what} It would be ${changes.join(", ")}.${told} `;
  }
  if (tool === TOOL.calendarDeleteEvent || tool === TOOL.calendarRespond) {
    const { what, told } = await eventInWords(input, timeZone);
    return `${what}${tool === TOOL.calendarDeleteEvent ? told : ""} `;
  }
  return "";
}
