import type { CalendarEventView, CalendarInfo } from "@alfred/shared";
import { addDays, localDay, localStamp, parseIsoDate, zonedToUtc } from "../../lib/zoned-time";
import { htmlToMarkdown } from "../../uploads/extract";

export type GcalTime = { dateTime?: string; date?: string; timeZone?: string };
export type GcalAttendee = {
  email: string;
  displayName?: string;
  responseStatus?: "needsAction" | "declined" | "tentative" | "accepted";
  self?: boolean;
  organizer?: boolean;
  optional?: boolean;
  resource?: boolean;
  comment?: string;
};
export type GcalEvent = {
  id: string;
  status?: "confirmed" | "tentative" | "cancelled";
  htmlLink?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: GcalTime;
  end?: GcalTime;
  attendees?: GcalAttendee[];
  organizer?: { email?: string; displayName?: string; self?: boolean };
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  recurringEventId?: string;
  recurrence?: string[];
  transparency?: "opaque" | "transparent";
  eventType?: string;
  updated?: string;
};
export type GcalCalendar = {
  id: string;
  summary?: string;
  summaryOverride?: string;
  primary?: boolean;
  accessRole: string;
  timeZone?: string;
  backgroundColor?: string;
  selected?: boolean;
  hidden?: boolean;
};

const DESCRIPTION_CHARS = 1200;

export function calendarInfo(calendar: GcalCalendar, account: string): CalendarInfo {
  return {
    account,
    id: calendar.id,
    name: calendar.summaryOverride ?? calendar.summary ?? calendar.id,
    primary: Boolean(calendar.primary),
    accessRole: calendar.accessRole,
    ...(calendar.timeZone ? { timeZone: calendar.timeZone } : {}),
    ...(calendar.backgroundColor ? { color: calendar.backgroundColor } : {}),
  };
}

/** When an event starts, as an instant; an all-day event starts at midnight in the owner's zone. */
export function startMs(time: GcalTime | undefined, timeZone: string): number {
  if (time?.dateTime) return Date.parse(time.dateTime);
  const date = time?.date ? parseIsoDate(time.date) : undefined;
  return date ? zonedToUtc(date, timeZone) : Number.NaN;
}

function plainDescription(text?: string): string | undefined {
  if (!text?.trim()) return undefined;
  const plain = /<[a-z][\s\S]*>/i.test(text) ? htmlToMarkdown(text) : text;
  const trimmed = plain.trim();
  return trimmed.length > DESCRIPTION_CHARS ? `${trimmed.slice(0, DESCRIPTION_CHARS)}…` : trimmed;
}

function meetLinkOf(event: GcalEvent): string | undefined {
  return (
    event.hangoutLink ??
    event.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video" && p.uri)?.uri
  );
}

export function eventView(
  event: GcalEvent,
  account: string,
  calendar: { id: string; color?: string },
  timeZone: string,
): CalendarEventView {
  const allDay = Boolean(event.start?.date && !event.start.dateTime);
  const startIso = event.start?.dateTime ?? event.start?.date ?? "";
  const endIso = event.end?.dateTime ?? event.end?.date ?? startIso;
  let start = localStamp(startIso, timeZone);
  let end = localStamp(endIso, timeZone);
  if (allDay) {
    const first = parseIsoDate(startIso);
    // Google's end date is the day after; people say the last day.
    const last = parseIsoDate(endIso);
    start = first ? localDay(first) : startIso;
    end = last ? localDay(addDays(last, -1)) : start;
  }
  const self = event.attendees?.find((a) => a.self);
  const attendees = event.attendees
    ?.filter((a) => !a.resource)
    .map((a) => ({
      email: a.email,
      ...(a.displayName ? { name: a.displayName } : {}),
      ...(a.responseStatus ? { response: a.responseStatus } : {}),
      ...(a.self ? { self: true } : {}),
    }));
  const description = plainDescription(event.description);
  const meetLink = meetLinkOf(event);
  const organizer = event.organizer?.self
    ? undefined
    : (event.organizer?.displayName ?? event.organizer?.email);
  return {
    account,
    calendarId: calendar.id,
    id: event.id,
    title: event.summary?.trim() || "(no title)",
    start,
    end,
    startIso,
    endIso,
    allDay,
    ...(event.location ? { location: event.location } : {}),
    ...(description ? { description } : {}),
    ...(meetLink ? { meetLink } : {}),
    ...(attendees?.length ? { attendees } : {}),
    ...(self?.responseStatus ? { myResponse: self.responseStatus } : {}),
    ...(organizer ? { organizer } : {}),
    ...(event.htmlLink ? { htmlLink: event.htmlLink } : {}),
    ...(event.recurringEventId || event.recurrence ? { recurring: true } : {}),
    ...(event.recurrence?.length ? { series: true } : {}),
    ...(calendar.color ? { color: calendar.color } : {}),
  };
}

/** Whether an event takes up the owner's time. */
export function blocksTime(event: GcalEvent): boolean {
  if (event.status === "cancelled" || event.transparency === "transparent") return false;
  if (event.eventType === "workingLocation") return false;
  return event.attendees?.find((a) => a.self)?.responseStatus !== "declined";
}
