/** Formatting shared by the Gmail and Calendar cards. Times show in the browser's zone. */

type Person = { name?: string; email: string };

/** "Sam Okafor <sam@x.com>" or "sam@x.com" as a name and an address. */
export function parsePerson(text: string): Person {
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(text);
  if (match) {
    const name = match[1]!.trim();
    return name ? { name, email: match[2]!.trim() } : { email: match[2]!.trim() };
  }
  return { email: text.trim() };
}

export const personName = (text: string) => {
  const person = parsePerson(text);
  return person.name ?? person.email;
};

/** A list of addresses, split on commas outside quotes and angle brackets. */
export function splitPeople(value: string | string[] | undefined): string[] {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const item of list) {
    let current = "";
    let quoted = false;
    let angled = false;
    for (const ch of item) {
      if (ch === '"') quoted = !quoted;
      else if (ch === "<") angled = true;
      else if (ch === ">") angled = false;
      if ((ch === "," || ch === ";") && !quoted && !angled) {
        if (current.trim()) out.push(current.trim());
        current = "";
      } else current += ch;
    }
    if (current.trim()) out.push(current.trim());
  }
  return out;
}

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const DAY = 86_400_000;

/** Whole days from today to the date's day, in local time. */
export function daysFromToday(date: Date, now = new Date()): number {
  return Math.round((startOfDay(date).getTime() - startOfDay(now).getTime()) / DAY);
}

const weekdayFormat = new Intl.DateTimeFormat("en-GB", { weekday: "short" });
const dayMonthFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const fullDayFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
});

/** The time as the browser writes it, like the rest of Alfred: "2:00 PM", or "14:00". */
export const timeOf = (date: Date) =>
  date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** "Wed". */
export const weekdayOf = (date: Date) => weekdayFormat.format(date);

/** A mail date the way an inbox shows it: the time today, the weekday this week, else the date. */
export function mailDate(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const days = daysFromToday(date, now);
  if (days === 0) return timeOf(date);
  if (days === -1) return "Yesterday";
  if (days > -7 && days < 0) return weekdayFormat.format(date);
  const dayMonth = dayMonthFormat.format(date);
  return date.getFullYear() === now.getFullYear() ? dayMonth : `${dayMonth} ${date.getFullYear()}`;
}

/** "Today", "Tomorrow", "Yesterday" or "Wed 23 Dec". */
export function dayLabel(date: Date, now = new Date()): string {
  const days = daysFromToday(date, now);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  const label = fullDayFormat.format(date).replace(",", "");
  return date.getFullYear() === now.getFullYear() ? label : `${label} ${date.getFullYear()}`;
}

/** A calendar date ("2026-12-21") as local midnight. */
export function localDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}

/**
 * Reads a time the way Alfred's server does: a bare date is that day, a time without an
 * offset is local, and anything with an offset is exact.
 */
export function parseWhen(text: string | undefined): { date: Date; allDay: boolean } | undefined {
  if (!text) return undefined;
  const trimmed = text.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return { date: localDate(trimmed), allDay: true };
  const local = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (local) {
    const [, y, mo, d, h, mi, s] = local.map(Number) as number[];
    return { date: new Date(y!, mo! - 1, d!, h!, mi!, s || 0), allDay: false };
  }
  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? undefined : { date, allDay: false };
}

/** How long, in words: "30 min", "1 hr", "1 hr 30 min", "2 days". */
export function duration(minutes: number): string {
  if (minutes >= 24 * 60 && minutes % (24 * 60) === 0) {
    const days = minutes / (24 * 60);
    return days === 1 ? "1 day" : `${days} days`;
  }
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (!h) return `${m} min`;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/** iCloud has no address for one conversation, so its mail opens at the inbox. */
export const isICloudId = (threadId: string) => /^ic[0-9a-f]{20}$/.test(threadId);

export const gmailThreadUrl = (account: string, threadId: string) =>
  isICloudId(threadId)
    ? "https://www.icloud.com/mail/"
    : `https://mail.google.com/mail/?authuser=${encodeURIComponent(account)}#all/${encodeURIComponent(threadId)}`;

export const gmailDraftsUrl = (account: string) =>
  `https://mail.google.com/mail/?authuser=${encodeURIComponent(account)}#drafts`;

/** Google's event link, opened in the right account. */
export function calendarEventUrl(
  htmlLink: string | undefined,
  account: string,
): string | undefined {
  if (!htmlLink) return undefined;
  try {
    const url = new URL(htmlLink);
    url.searchParams.set("authuser", account);
    return url.toString();
  } catch {
    return htmlLink;
  }
}

/** "Sam", "Sam and Kim", "Sam, Kim and 2 others". */
export function namesList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`;
}

/** A day count away from a local date, keeping local midnight across clock changes. */
const addLocalDays = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/** When an event runs. For all-day events `end` is the last day, as people say it. */
export type Span = { start: Date; end: Date; allDay: boolean };

export function eventSpan(event: { startIso: string; endIso: string; allDay: boolean }): Span {
  if (!event.allDay)
    return { start: new Date(event.startIso), end: new Date(event.endIso), allDay: false };
  const start = localDate(event.startIso);
  // Google's end date is the day after the last day.
  const last = addLocalDays(localDate(event.endIso), -1);
  return { start, end: new Date(Math.max(last.getTime(), start.getTime())), allDay: true };
}

/** A new event's times from what Alfred asked for, read the way the server reads them. */
export function spanFromArgs(
  start: string | undefined,
  end: string | undefined,
  durationMinutes: number | undefined,
): Span | undefined {
  const from = parseWhen(start);
  if (!from) return undefined;
  if (from.allDay) {
    const last = end ? parseWhen(end)?.date : from.date;
    return { start: from.date, end: last ?? from.date, allDay: true };
  }
  const to = end
    ? parseWhen(end)?.date
    : new Date(from.date.getTime() + (durationMinutes ?? 60) * 60_000);
  return { start: from.date, end: to ?? from.date, allDay: false };
}

/** Where an event lands when it moves. Moving only the start keeps its length, as on the server. */
export function movedSpan(before: Span, start?: string, end?: string): Span {
  if (!start && !end) return before;
  if (start && !end) {
    const moved = parseWhen(start);
    if (!moved) return before;
    const extraDays = before.allDay
      ? daysFromToday(before.end, before.start)
      : Math.max(0, Math.round((before.end.getTime() - before.start.getTime()) / DAY) - 1);
    if (moved.allDay)
      return { start: moved.date, end: addLocalDays(moved.date, extraDays), allDay: true };
    const length = before.allDay
      ? (extraDays + 1) * DAY
      : before.end.getTime() - before.start.getTime();
    return { start: moved.date, end: new Date(moved.date.getTime() + length), allDay: false };
  }
  const kept = before.allDay
    ? `${before.start.getFullYear()}-${String(before.start.getMonth() + 1).padStart(2, "0")}-${String(before.start.getDate()).padStart(2, "0")}`
    : before.start.toISOString();
  return spanFromArgs(start ?? kept, end, undefined) ?? before;
}

/** "Tue 22 Dec, 10:00 AM to 11:00 AM", "Today, all day", "Mon 21 Dec to Wed 23 Dec". */
export function spanText(span: Span, now = new Date()): string {
  const first = dayLabel(span.start, now);
  if (span.allDay) {
    return daysFromToday(span.end, span.start) > 0
      ? `${first} to ${dayLabel(span.end, now)}`
      : `${first}, all day`;
  }
  if (daysFromToday(span.end, span.start) === 0 || span.end.getTime() === span.start.getTime())
    return `${first}, ${timeOf(span.start)} to ${timeOf(span.end)}`;
  return `${first} ${timeOf(span.start)} to ${dayLabel(span.end, now)} ${timeOf(span.end)}`;
}

/** How long a span lasts, in words. */
export function spanLength(span: Span): string {
  if (span.allDay) return duration((daysFromToday(span.end, span.start) + 1) * 24 * 60);
  return duration(Math.round((span.end.getTime() - span.start.getTime()) / 60_000));
}
