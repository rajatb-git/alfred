import type {
  CalendarChangeResult,
  CalendarEventsResult,
  CalendarEventView,
  CalendarInfo,
  CalendarListResult,
  FreeSlot,
  FreeTimeResult,
} from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import type { RequestContext } from "@mastra/core/request-context";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { contextInView, readContext } from "../../agent/context";
import { registerToolset } from "../../agent/toolsets";
import { randomToken } from "../../lib/ids";
import { mapLimit } from "../../lib/map-limit";
import {
  addDays,
  DAY_MS,
  isoDate,
  localParts,
  localStamp,
  parseWhen,
  type When,
  zonedToUtc,
} from "../../lib/zoned-time";
import { services } from "../../services";
import { describeAccounts, listAccounts } from "../accounts";
import {
  allGoogleClients,
  GoogleApiError,
  type GoogleClient,
  getGoogleClient,
  googleErrorMessage,
} from "../client";
import { parseAddressList } from "../gmail/mime";
import {
  blocksTime,
  calendarInfo,
  eventView,
  type GcalCalendar,
  type GcalEvent,
  type GcalTime,
  startMs,
} from "./format";
import { DEFAULT_WORKING_HOURS, freeSlots, type Interval, type WorkingHours } from "./freebusy";

export const CALENDAR = "https://www.googleapis.com/calendar/v3";
const DEFAULT_DAYS = 7;
const MAX_RANGE_DAYS = 92;

class CalendarInputError extends Error {}

function situation(requestContext?: RequestContext): { timeZone: string; now: number } {
  try {
    const ctx = readContext(requestContext);
    return { timeZone: ctx.timezone, now: ctx.now.getTime() };
  } catch {
    return { timeZone: "UTC", now: Date.now() };
  }
}

/**
 * The range a request asks about. A bare date as the end means the whole of that day,
 * so "2026-12-21 to 2026-12-21" is one day, and no end means a week. An end at or before
 * the start on the same day (a small model asking about "today" as 14:00 to 14:00) means that
 * whole day.
 */
function rangeOf(
  timeMin: string | undefined,
  timeMax: string | undefined,
  timeZone: string,
  now: number,
): Interval {
  const start = timeMin ? parseWhen(timeMin, timeZone).ms : now;
  let end = start + DEFAULT_DAYS * DAY_MS;
  if (timeMax) {
    const when = parseWhen(timeMax, timeZone);
    end = when.date ? parseWhen(isoDate(addDays(when.date, 1)), timeZone).ms : when.ms;
  }
  if (end <= start) {
    const { year, month, day } = localParts(start, timeZone);
    const endDay = localParts(end, timeZone);
    if (endDay.year !== year || endDay.month !== month || endDay.day !== day) {
      throw new CalendarInputError("The end of the range has to come after its start.");
    }
    const date = { year, month, day };
    return { start: zonedToUtc(date, timeZone), end: zonedToUtc(addDays(date, 1), timeZone) };
  }
  if (end - start > MAX_RANGE_DAYS * DAY_MS) {
    throw new CalendarInputError(`Ask about ${MAX_RANGE_DAYS} days at most at a time.`);
  }
  return { start, end };
}

const iso = (ms: number) => new Date(ms).toISOString();
const failure = (error: unknown): { error: string } => ({ error: googleErrorMessage(error) });

async function calendarsOf(client: GoogleClient, signal?: AbortSignal): Promise<GcalCalendar[]> {
  const list = await client.request<{ items?: GcalCalendar[] }>(
    "GET",
    `${CALENDAR}/users/me/calendarList`,
    {
      query: { maxResults: 250 },
      signal,
    },
  );
  return list.items ?? [];
}

/** The calendars the owner sees in Google Calendar, or just the one they named. */
export async function shownCalendars(
  client: GoogleClient,
  calendarId?: string,
  signal?: AbortSignal,
) {
  if (calendarId) return [{ id: calendarId, accessRole: "owner" } as GcalCalendar];
  return (await calendarsOf(client, signal)).filter((c) => c.primary || (c.selected && !c.hidden));
}

export async function eventsIn(
  client: GoogleClient,
  calendar: GcalCalendar,
  range: Interval,
  options: { query?: string; timeZone: string; signal?: AbortSignal; pages?: number },
): Promise<GcalEvent[]> {
  const events: GcalEvent[] = [];
  let pageToken: string | undefined;
  // Two pages is 500 events, more than any sensible question needs.
  for (let page = 0; page < (options.pages ?? 2); page++) {
    const result = await client.request<{ items?: GcalEvent[]; nextPageToken?: string }>(
      "GET",
      `${CALENDAR}/calendars/${encodeURIComponent(calendar.id)}/events`,
      {
        query: {
          timeMin: iso(range.start),
          timeMax: iso(range.end),
          singleEvents: true,
          orderBy: "startTime",
          maxResults: 250,
          timeZone: options.timeZone,
          ...(options.query ? { q: options.query } : {}),
          ...(pageToken ? { pageToken } : {}),
        },
        signal: options.signal,
      },
    );
    events.push(...(result.items ?? []));
    pageToken = result.nextPageToken;
    if (!pageToken) break;
  }
  return events.filter((e) => e.status !== "cancelled");
}

/** Runs a read for one named account or for every account, keeping what each one found. */
async function acrossAccounts<T>(
  account: string | string[] | undefined,
  read: (client: GoogleClient) => Promise<T[]>,
): Promise<{ found: T[]; errors: { account: string; error: string }[]; accounts: string[] }> {
  const refs = account === undefined ? [] : Array.isArray(account) ? account : [account];
  const clients = refs.length
    ? await Promise.all(refs.map((ref) => getGoogleClient(ref)))
    : await allGoogleClients();
  if (!clients.length) throw new CalendarInputError("No Google account is connected.");
  const unique = clients.filter(
    (c, i) => clients.findIndex((d) => d.account.id === c.account.id) === i,
  );
  const settled = await Promise.allSettled(unique.map(read));
  const found: T[] = [];
  const errors: { account: string; error: string }[] = [];
  settled.forEach((outcome, i) => {
    if (outcome.status === "fulfilled") found.push(...outcome.value);
    else
      errors.push({ account: unique[i]!.account.email, error: googleErrorMessage(outcome.reason) });
  });
  return { found, errors, accounts: unique.map((c) => c.account.email) };
}

const accountField = z
  .string()
  .optional()
  .describe("Account email or label; leave out for the default (or all, when reading)");
const whenField = (what: string) =>
  z
    .string()
    .describe(
      `${what}: 2026-12-21T14:00 is that time in the owner's zone, 2026-12-21 is the whole day, an offset or Z is exact`,
    );

export const calendarListCalendarsTool = createTool({
  id: TOOL.calendarListCalendars,
  description: "List the owner's calendars in every connected account, or in one.",
  inputSchema: z.object({ account: accountField }),
  execute: async ({ account }, { abortSignal }): Promise<CalendarListResult> => {
    try {
      const { found, errors } = await acrossAccounts(account, async (client) =>
        (await calendarsOf(client, abortSignal)).map((c) => calendarInfo(c, client.account.email)),
      );
      const calendars: CalendarInfo[] = found.sort(
        (a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name),
      );
      return { calendars, ...(errors.length ? { errors } : {}) };
    } catch (error) {
      return { calendars: [], ...failure(error) };
    }
  },
});

export async function listEvents(
  input: {
    timeMin?: string;
    timeMax?: string;
    query?: string;
    account?: string;
    calendarId?: string;
    max?: number;
  },
  context: { timeZone: string; now: number; signal?: AbortSignal },
): Promise<CalendarEventsResult> {
  const range = rangeOf(input.timeMin, input.timeMax, context.timeZone, context.now);
  const { found, errors } = await acrossAccounts(input.account, async (client) => {
    const calendars = await shownCalendars(client, input.calendarId, context.signal);
    const lists = await mapLimit(calendars, 4, async (calendar) =>
      (await eventsIn(client, calendar, range, { ...context, query: input.query })).map(
        (event) => ({
          sort: startMs(event.start, context.timeZone),
          view: eventView(
            event,
            client.account.email,
            { id: calendar.id, color: calendar.backgroundColor },
            context.timeZone,
          ),
        }),
      ),
    );
    return lists.flat();
  });
  // The same meeting can sit in two calendars; show it once.
  const seen = new Set<string>();
  const events: CalendarEventView[] = found
    .sort((a, b) => a.sort - b.sort || Number(b.view.allDay) - Number(a.view.allDay))
    .filter(({ view }) => {
      const key = `${view.title}|${view.startIso}|${view.endIso}`;
      return !seen.has(key) && Boolean(seen.add(key));
    })
    .slice(0, input.max ?? 60)
    .map(({ view }) => view);
  return {
    timeMin: iso(range.start),
    timeMax: iso(range.end),
    events,
    ...(errors.length ? { errors } : {}),
  };
}

export const calendarListEventsTool = createTool({
  id: TOOL.calendarListEvents,
  description:
    "List events between two times across every connected account (or one). Without times it covers the next 7 days.",
  inputSchema: z.object({
    timeMin: whenField("Start of the range").optional(),
    timeMax: whenField("End of the range").optional(),
    query: z.string().optional().describe("Words to look for in the events"),
    account: accountField,
    calendarId: z.string().optional(),
    max: z.number().int().min(1).max(200).optional(),
  }),
  execute: async (input, { requestContext, abortSignal }): Promise<CalendarEventsResult> => {
    const { timeZone, now } = situation(requestContext);
    try {
      return await listEvents(input, { timeZone, now, signal: abortSignal });
    } catch (error) {
      return {
        timeMin: input.timeMin ?? "",
        timeMax: input.timeMax ?? "",
        events: [],
        ...failure(error),
      };
    }
  },
});

const workingHoursSchema = z.object({
  start: z.string().describe("24-hour time, like 09:00"),
  end: z.string().describe("24-hour time, like 17:30"),
  days: z
    .array(z.number().int().min(0).max(6))
    .optional()
    .describe("0 is Sunday; Monday to Friday by default"),
});

async function findFreeTime(
  input: {
    timeMin?: string;
    timeMax?: string;
    durationMinutes?: number;
    accounts?: string[];
    workingHours?: z.infer<typeof workingHoursSchema>;
    anyTime?: boolean;
    max?: number;
  },
  context: { timeZone: string; now: number; signal?: AbortSignal },
): Promise<FreeTimeResult> {
  const asked = rangeOf(input.timeMin, input.timeMax, context.timeZone, context.now);
  // Free time in the past is no use to anyone.
  const range = { start: Math.max(asked.start, context.now), end: asked.end };
  const durationMinutes = input.durationMinutes ?? 30;
  const hours: WorkingHours | null = input.anyTime
    ? null
    : input.workingHours
      ? { ...input.workingHours, days: input.workingHours.days ?? DEFAULT_WORKING_HOURS.days }
      : DEFAULT_WORKING_HOURS;
  const { found, errors, accounts } = await acrossAccounts(input.accounts, async (client) => {
    // Only the owner's own calendars hold their time; holidays and shared calendars don't.
    const calendars = (await calendarsOf(client, context.signal)).filter(
      (c) => c.primary || (c.accessRole === "owner" && c.selected && !c.hidden),
    );
    const lists = await mapLimit(calendars, 4, (calendar) =>
      eventsIn(client, calendar, range, context),
    );
    return lists
      .flat()
      .filter(blocksTime)
      .map((event) => ({
        start: startMs(event.start, context.timeZone),
        end: startMs(event.end, context.timeZone),
      }))
      .filter((span) => !Number.isNaN(span.start) && !Number.isNaN(span.end));
  });
  if (errors.length === accounts.length) {
    return {
      timeMin: iso(range.start),
      timeMax: iso(range.end),
      durationMinutes,
      accounts,
      slots: [],
      errors,
      error: "None of the calendars could be read, so there's no telling when the owner is free.",
    };
  }
  const slots: FreeSlot[] = freeSlots(
    found,
    range,
    durationMinutes * 60_000,
    hours,
    context.timeZone,
  )
    .slice(0, input.max ?? 12)
    .map((slot) => ({
      start: localStamp(slot.start, context.timeZone),
      end: localStamp(slot.end, context.timeZone),
      startIso: iso(slot.start),
      endIso: iso(slot.end),
      minutes: Math.round((slot.end - slot.start) / 60_000),
    }));
  return {
    timeMin: iso(range.start),
    timeMax: iso(range.end),
    durationMinutes,
    accounts,
    workingHours: hours,
    slots,
    ...(errors.length ? { errors } : {}),
  };
}

export const calendarFindFreeTimeTool = createTool({
  id: TOOL.calendarFindFreeTime,
  description:
    "Find free time for a meeting of a given length, free in every connected calendar (or the accounts named). Uses working hours, Monday to Friday 09:00 to 18:00, unless told otherwise.",
  inputSchema: z.object({
    timeMin: whenField("Earliest start").optional(),
    timeMax: whenField("Latest end").optional(),
    durationMinutes: z
      .number()
      .int()
      .min(5)
      .max(24 * 60)
      .optional()
      .describe("Default 30"),
    accounts: z
      .array(z.string())
      .optional()
      .describe("Accounts that must all be free; all by default"),
    workingHours: workingHoursSchema.optional(),
    anyTime: z.boolean().optional().describe("Ignore working hours, for evenings and weekends"),
    max: z.number().int().min(1).max(40).optional(),
  }),
  execute: async (input, { requestContext, abortSignal }): Promise<FreeTimeResult> => {
    const { timeZone, now } = situation(requestContext);
    try {
      return await findFreeTime(input, { timeZone, now, signal: abortSignal });
    } catch (error) {
      return {
        timeMin: input.timeMin ?? "",
        timeMax: input.timeMax ?? "",
        durationMinutes: input.durationMinutes ?? 30,
        accounts: [],
        slots: [],
        ...failure(error),
      };
    }
  },
});

/**
 * Start and end as Google wants them. A bare date makes an all-day event, and a bare end
 * date is the last day, not the day after as Google counts it.
 */
function eventTimes(
  start: string,
  end: string | undefined,
  durationMinutes: number | undefined,
  timeZone: string,
  /** The zone the event keeps, when it isn't the one its times are read in. */
  eventZone = timeZone,
): { start: GcalTime; end: GcalTime } {
  const from: When = parseWhen(start, timeZone);
  if (from.date) {
    const last = end ? parseWhen(end, timeZone).date : from.date;
    if (!last) throw new CalendarInputError("An all-day event ends on a date, like 2026-12-22.");
    const after = addDays(last, 1);
    if (isoDate(after) <= isoDate(from.date))
      throw new CalendarInputError("The event has to end after it starts.");
    return { start: { date: isoDate(from.date) }, end: { date: isoDate(after) } };
  }
  const to = end ? parseWhen(end, timeZone).ms : from.ms + (durationMinutes ?? 60) * 60_000;
  if (to <= from.ms) throw new CalendarInputError("The event has to end after it starts.");
  return {
    start: { dateTime: iso(from.ms), timeZone: eventZone },
    end: { dateTime: iso(to), timeZone: eventZone },
  };
}

function attendeeList(addresses: string[] | undefined) {
  if (!addresses?.length) return undefined;
  return parseAddressList(addresses).map((a) => ({
    email: a.email,
    ...(a.name ? { displayName: a.name } : {}),
  }));
}

export const eventUrl = (calendarId: string, eventId: string) =>
  `${CALENDAR}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;

const notifyField = z
  .boolean()
  .optional()
  .describe("Email the guests about it (default true when there are guests)");

/** "January 8", said in December, is easily put in the year that's ending. */
function pastProblem(
  start: string,
  inThePast: boolean | undefined,
  requestContext: Record<string, unknown> | undefined,
): string | undefined {
  const { timezone = "UTC", now = new Date() } = contextInView(requestContext) ?? {};
  const isPast = parseWhen(start, timezone).ms < new Date(now).getTime() - DAY_MS;
  if (!isPast || inThePast) return undefined;
  const today = isoDate(localParts(new Date(now).getTime(), timezone));
  return `NOT DONE. ${start} is in the past, as today is ${today}. If they mean the coming one, use that year. Only if they do want it in the past, set inThePast.`;
}

const inThePast = z.boolean().optional().describe("true only when they want it on a day gone by");

export const calendarCreateEventTool = createTool({
  id: TOOL.calendarCreateEvent,
  description:
    "Add an event to a calendar. Times without an offset are in the owner's zone; a bare date makes an all-day event. The owner approves it first.",
  inputSchema: z.object({
    summary: z.string().describe("The event's title"),
    start: whenField("Start"),
    end: whenField("End; a bare date is the last day of an all-day event").optional(),
    durationMinutes: z
      .number()
      .int()
      .min(5)
      .optional()
      .describe("Used when there's no end; default 60"),
    timezone: z.string().optional().describe("IANA zone, if not the owner's"),
    description: z.string().optional(),
    location: z.string().optional(),
    attendees: z.array(z.string()).optional().describe("Guests' email addresses"),
    addMeet: z.boolean().optional().describe("Add a Google Meet link"),
    notifyAttendees: notifyField,
    account: accountField,
    calendarId: z.string().optional().describe("Default: the account's main calendar"),
    inThePast,
  }),
  requireApproval: true,
  // An untitled event, or one with times that don't work, is sent back before the owner is asked.
  beforeApproval: (input, { requestContext }) => {
    const timeZone = input.timezone ?? contextInView(requestContext)?.timezone ?? "UTC";
    let error = input.summary.trim() ? undefined : "Give the event a title.";
    try {
      eventTimes(input.start, input.end, input.durationMinutes, timeZone);
      error ??= pastProblem(input.start, input.inThePast, requestContext);
    } catch (problem) {
      if (!(problem instanceof CalendarInputError)) throw problem;
      error ??= problem.message;
    }
    return error ? { proceed: false, output: { error } } : undefined;
  },
  execute: async (input, { requestContext, abortSignal }): Promise<CalendarChangeResult> => {
    const { timeZone: ownerZone } = situation(requestContext);
    try {
      const timeZone = input.timezone ?? ownerZone;
      const client = await getGoogleClient(input.account);
      const calendarId = input.calendarId ?? "primary";
      const attendees = attendeeList(input.attendees);
      const body = {
        summary: input.summary,
        ...(input.description ? { description: input.description } : {}),
        ...(input.location ? { location: input.location } : {}),
        ...eventTimes(input.start, input.end, input.durationMinutes, timeZone),
        ...(attendees ? { attendees } : {}),
        ...(input.addMeet
          ? {
              conferenceData: {
                createRequest: {
                  requestId: randomToken(12),
                  conferenceSolutionKey: { type: "hangoutsMeet" },
                },
              },
            }
          : {}),
      };
      const created = await client.request<GcalEvent>(
        "POST",
        `${CALENDAR}/calendars/${encodeURIComponent(calendarId)}/events`,
        {
          query: {
            sendUpdates: attendees && input.notifyAttendees !== false ? "all" : "none",
            ...(input.addMeet ? { conferenceDataVersion: 1 } : {}),
          },
          body,
          signal: abortSignal,
        },
      );
      return {
        account: client.account.email,
        event: eventView(created, client.account.email, { id: calendarId }, ownerZone),
      };
    } catch (error) {
      return failure(error);
    }
  },
});

const eventRef = {
  eventId: z.string(),
  account: accountField,
  calendarId: z.string().optional().describe("Default: the account's main calendar"),
};

/** A small model makes up an event's id, so that's sent back before the owner is asked. */
async function eventIsThere(input: { eventId: string; account?: string; calendarId?: string }) {
  try {
    const client = await getGoogleClient(input.account);
    await client.request("GET", eventUrl(input.calendarId ?? "primary", input.eventId));
  } catch (error) {
    // Anything else, such as no connection, is told when it's tried.
    if (!(error instanceof GoogleApiError) || error.status !== 404) return undefined;
    return {
      proceed: false as const,
      output: {
        error: `NOT DONE. No event has the id "${input.eventId}". If it isn't on the calendar yet, use calendar_create_event. Otherwise get its id from calendar_list_events.`,
      },
    };
  }
  return undefined;
}

export const calendarUpdateEventTool = createTool({
  id: TOOL.calendarUpdateEvent,
  description:
    "Change an event: move it, rename it, or change its place, notes or guests. Moving the start alone keeps its length. The owner approves it first.",
  inputSchema: z.object({
    ...eventRef,
    summary: z.string().optional(),
    start: whenField("New start").optional(),
    end: whenField("New end").optional(),
    description: z.string().optional(),
    location: z.string().optional(),
    attendees: z.array(z.string()).optional().describe("The full new guest list"),
    addMeet: z.boolean().optional(),
    notifyAttendees: notifyField,
    inThePast,
  }),
  requireApproval: true,
  beforeApproval: async (input, { requestContext }) => {
    const error = input.start && pastProblem(input.start, input.inThePast, requestContext);
    return error ? { proceed: false, output: { error } } : eventIsThere(input);
  },
  execute: async (input, { requestContext, abortSignal }): Promise<CalendarChangeResult> => {
    const { timeZone } = situation(requestContext);
    try {
      const client = await getGoogleClient(input.account);
      const calendarId = input.calendarId ?? "primary";
      const url = eventUrl(calendarId, input.eventId);
      const current = await client.request<GcalEvent>("GET", url, { signal: abortSignal });
      const patch: Record<string, unknown> = {};
      if (input.summary !== undefined) patch.summary = input.summary;
      if (input.description !== undefined) patch.description = input.description;
      if (input.location !== undefined) patch.location = input.location;
      if (input.attendees) {
        // Keep what Google knows about guests who stay, such as their answers.
        const kept = new Map((current.attendees ?? []).map((a) => [a.email.toLowerCase(), a]));
        patch.attendees = (attendeeList(input.attendees) ?? []).map(
          (a) => kept.get(a.email.toLowerCase()) ?? a,
        );
      }
      if (input.start || input.end) {
        const oldStart = startMs(current.start, timeZone);
        const oldEnd = startMs(current.end, timeZone);
        const allDay = Boolean(current.start?.date);
        const start = input.start ?? (allDay ? current.start!.date! : current.start!.dateTime!);
        let end = input.end;
        if (!end && input.start) {
          // Same length as before, wherever it moves to.
          const moved = parseWhen(input.start, timeZone);
          end = moved.date
            ? isoDate(
                addDays(moved.date, Math.max(0, Math.round((oldEnd - oldStart) / DAY_MS) - 1)),
              )
            : iso(moved.ms + (oldEnd - oldStart));
        }
        Object.assign(patch, eventTimes(start, end, undefined, timeZone, current.start?.timeZone));
      }
      if (input.addMeet && !current.hangoutLink) {
        patch.conferenceData = {
          createRequest: {
            requestId: randomToken(12),
            conferenceSolutionKey: { type: "hangoutsMeet" },
          },
        };
      }
      if (!Object.keys(patch).length)
        return { error: "Nothing to change: say what should be different." };
      const hasGuests = Boolean(
        (patch.attendees as unknown[] | undefined)?.length ?? current.attendees?.length,
      );
      const updated = await client.request<GcalEvent>("PATCH", url, {
        query: {
          sendUpdates: hasGuests && input.notifyAttendees !== false ? "all" : "none",
          ...(patch.conferenceData ? { conferenceDataVersion: 1 } : {}),
        },
        body: patch,
        signal: abortSignal,
      });
      return {
        account: client.account.email,
        event: eventView(updated, client.account.email, { id: calendarId }, timeZone),
      };
    } catch (error) {
      return failure(error);
    }
  },
});

export const calendarDeleteEventTool = createTool({
  id: TOOL.calendarDeleteEvent,
  description: "Delete an event from a calendar. The owner approves it first.",
  inputSchema: z.object({ ...eventRef, notifyAttendees: notifyField }),
  requireApproval: true,
  beforeApproval: eventIsThere,
  execute: async (input, { requestContext, abortSignal }): Promise<CalendarChangeResult> => {
    const { timeZone } = situation(requestContext);
    try {
      const client = await getGoogleClient(input.account);
      const calendarId = input.calendarId ?? "primary";
      const url = eventUrl(calendarId, input.eventId);
      const current = await client.request<GcalEvent>("GET", url, { signal: abortSignal });
      await client.request("DELETE", url, {
        query: {
          sendUpdates:
            current.attendees?.length && input.notifyAttendees !== false ? "all" : "none",
        },
        signal: abortSignal,
      });
      return {
        account: client.account.email,
        deleted: true,
        event: eventView(current, client.account.email, { id: calendarId }, timeZone),
      };
    } catch (error) {
      return failure(error);
    }
  },
});

export const calendarRespondTool = createTool({
  id: TOOL.calendarRespond,
  description: "Accept, decline or tentatively accept an invitation. The owner approves it first.",
  inputSchema: z.object({
    ...eventRef,
    response: z.enum(["accepted", "declined", "tentative"]),
    comment: z.string().optional().describe("A short note for the organiser"),
  }),
  requireApproval: true,
  beforeApproval: eventIsThere,
  execute: async (input, { requestContext, abortSignal }): Promise<CalendarChangeResult> => {
    const { timeZone } = situation(requestContext);
    try {
      const client = await getGoogleClient(input.account);
      const calendarId = input.calendarId ?? "primary";
      const url = eventUrl(calendarId, input.eventId);
      const current = await client.request<GcalEvent>("GET", url, { signal: abortSignal });
      const me = client.account.email.toLowerCase();
      const attendees = current.attendees ?? [];
      const mine = attendees.find((a) => a.self || a.email.toLowerCase() === me);
      if (!mine) {
        return {
          error: "The owner isn't a guest of that event, so there's no invitation to answer.",
        };
      }
      const updated = await client.request<GcalEvent>("PATCH", url, {
        query: { sendUpdates: "all" },
        body: {
          attendees: attendees.map((a) =>
            a === mine
              ? {
                  ...a,
                  responseStatus: input.response,
                  ...(input.comment ? { comment: input.comment } : {}),
                }
              : a,
          ),
        },
        signal: abortSignal,
      });
      return {
        account: client.account.email,
        response: input.response,
        event: eventView(updated, client.account.email, { id: calendarId }, timeZone),
      };
    } catch (error) {
      return failure(error);
    }
  },
});

registerToolset({
  id: "calendar",
  summary: "the owner's calendars: what's on, free time, making and changing events",
  describe: async (ctx) => {
    const accounts = await describeAccounts(services().db);
    return accounts
      ? `calendar_*: the owner's calendars in ${accounts}. The owner's time zone is ${ctx.timezone}. Reading needs no approval; creating, changing, deleting and answering invitations are approved by the owner.`
      : null;
  },
  tools: async () => {
    if (!(await listAccounts(services().db)).length) return {};
    return {
      [TOOL.calendarListCalendars]: calendarListCalendarsTool,
      [TOOL.calendarListEvents]: calendarListEventsTool,
      [TOOL.calendarFindFreeTime]: calendarFindFreeTimeTool,
      [TOOL.calendarCreateEvent]: calendarCreateEventTool,
      [TOOL.calendarUpdateEvent]: calendarUpdateEventTool,
      [TOOL.calendarDeleteEvent]: calendarDeleteEventTool,
      [TOOL.calendarRespond]: calendarRespondTool,
    };
  },
});
