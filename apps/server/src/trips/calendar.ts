import type { TripBooking } from "@alfred/shared";
import { z } from "zod";
import { type Db, one, run } from "../db/client";
import type { GcalEvent, GcalTime } from "../google/calendar/format";
import { eventsIn, shownCalendars } from "../google/calendar/tools";
import { allGoogleClients, googleErrorMessage } from "../google/client";
import { askForJson } from "../google/gmail/new-mail";
import { DAY_MS, isoDate, localParts } from "../lib/zoned-time";
import { dayOf, type NewBooking, shift, TRAVEL } from "./store";

/** An event as it bears on trips. Its times are the clock where it happens. */
export type TripEvent = {
  key: string;
  title: string;
  /** All it says, to look for numbers and names in. */
  text: string;
  /** As 2027-06-02T09:40, or 2027-06-02 when it's all day. */
  start: string;
  /** The last day, for one that's all day. */
  end: string;
  startMs: number;
  place?: string;
  link?: string;
  /** Google made it from a booking email. */
  fromGoogle: boolean;
};

/** The wall-clock time at an instant, as 2027-06-02T09:40. */
export function clockIn(ms: number, timezone: string): string {
  const parts = localParts(ms, timezone);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${isoDate(parts)}T${two(parts.hour)}:${two(parts.minute)}`;
}

const LOOK_BACK_DAYS = 7;
export const LOOK_AHEAD_DAYS = 365;

/** The next year of every calendar the owner shows, less what repeats or they said no to. */
export async function readCalendar(
  timezone: string,
): Promise<{ events: TripEvent[]; problems: string[] }> {
  const range = {
    start: Date.now() - LOOK_BACK_DAYS * DAY_MS,
    end: Date.now() + LOOK_AHEAD_DAYS * DAY_MS,
  };
  const events = new Map<string, TripEvent>();
  const problems: string[] = [];
  for (const client of await allGoogleClients()) {
    try {
      for (const calendar of await shownCalendars(client)) {
        const clock = (time: GcalTime) =>
          clockIn(Date.parse(time.dateTime!), time.timeZone ?? calendar.timeZone ?? timezone);
        const list = await eventsIn(client, calendar, range, { timeZone: timezone, pages: 20 });
        for (const event of list.filter(isOneOff)) {
          const { start = {}, end = {}, summary = "", location, description = "" } = event;
          const found: TripEvent = {
            key: `${client.account.email} ${event.id} ${event.updated ?? ""}`,
            title: summary.trim() || "(no title)",
            text: `${summary} ${location ?? ""} ${description}`,
            start: start.date ?? clock(start),
            // Google's end day is the day after.
            end: end.date ? shift(end.date, -1) : clock(end),
            startMs: Date.parse(start.dateTime ?? `${start.date}T12:00:00Z`),
            place: location,
            link: event.htmlLink,
            fromGoogle: event.eventType === "fromGmail",
          };
          // The same event can sit in two calendars.
          events.set(`${found.title} ${found.start}`, found);
        }
      }
    } catch (error) {
      problems.push(`${client.account.email}'s calendar: ${googleErrorMessage(error)}`);
    }
  }
  return { events: [...events.values()], problems };
}

function isOneOff(event: GcalEvent): boolean {
  if (event.recurringEventId || !event.start || !event.end) return false;
  if (event.eventType && !["default", "fromGmail"].includes(event.eventType)) return false;
  return event.attendees?.find((a) => a.self)?.responseStatus !== "declined";
}

const squeeze = (value: string) => value.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
const FLIGHT_NUMBER = /\b(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])\s?\d{1,4}\b/;
const ON_THE_WAY = /\b(flight|fly|flying|train|bus|coach|ferry|boat|depart|leave for)\b/i;
/** Words that many bookings share, so they don't show that an event is about this one. */
const COMMON = new Set(
  "hotel hostel dinner lunch breakfast table reservation restaurant tour visit check booking stay airbnb apartment".split(
    " ",
  ),
);
const daysApart = (a: string, b: string) =>
  Math.abs(Date.parse(dayOf(a)) - Date.parse(dayOf(b))) / DAY_MS;

/** Whether an event is about a booking: its number, its name, or its place at about that time. */
function isAbout(event: TripEvent, booking: TripBooking): boolean {
  const near = Math.min(
    daysApart(event.start, booking.start),
    daysApart(event.start, booking.end ?? booking.start),
  );
  if (near > 2) return false;
  const text = squeeze(event.text);
  if (TRAVEL.has(booking.kind)) {
    const number = FLIGHT_NUMBER.exec(booking.title)?.[0];
    const theirs = FLIGHT_NUMBER.exec(event.title)?.[0];
    if (number && text.includes(squeeze(number))) return true;
    if (number && theirs) return false;
    const to = squeeze(booking.to?.replace(/\(.*?\)/g, "").split(",")[0] ?? "");
    return near <= 1 && ON_THE_WAY.test(event.text) && to.length > 2 && text.includes(to);
  }
  if (booking.confirmation && text.includes(squeeze(booking.confirmation))) return true;
  const names = (booking.title.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter(
    (word) => !COMMON.has(word),
  );
  // Most of the name, as one word of it can be a street or a district.
  return names.filter((word) => text.includes(word)).length * 2 > names.length;
}

/** The events about a booking, the nearest to its time first. */
export function eventsFor(booking: TripBooking, events: TripEvent[]): TripEvent[] {
  const gap = (event: TripEvent) => Math.abs(Date.parse(event.start) - Date.parse(booking.start));
  return events.filter((event) => isAbout(event, booking)).sort((a, b) => gap(a) - gap(b));
}

/** Events worth asking the model about: made from an email, worded like travel, or days long. */
export const looksLikeTravel = (event: TripEvent) =>
  event.fromGoogle ||
  ON_THE_WAY.test(event.title) ||
  FLIGHT_NUMBER.test(event.title) ||
  /\b(hotel|hostel|airbnb|check[- ]?(in|out)|cruise|airport|rental car|car hire|trip|vacation|holiday|travel|dinner|reservation|tour|museum|tickets?)\b/i.test(
    `${event.title} ${event.place ?? ""}`,
  ) ||
  (!event.start.includes("T") && daysApart(event.start, event.end) >= 2);

const SYSTEM = `You read one calendar event and say what it is, for someone who keeps their trips in order.
Answer with one JSON object and nothing else:
{"kind": "flight" | "train" | "bus" | "boat" | "car" | "stay" | "food" | "activity" | "trip" | "none", "title": "...", "from": "...", "to": "...", "city": "..."}
- stay is a hotel or another place to sleep. trip is being away for days, such as "Lisbon with Jo". none is everything else: work, appointments, birthdays, school and things at home.
- title is the flight or train number, or the name of the hotel, restaurant or activity.
- from and to are cities, only for travel. city is the city it's in or goes to, if the event says.
- Leave out what the event doesn't say. Never make anything up.`;

const readingSchema = z.object({
  kind: z.enum([
    "flight",
    "train",
    "bus",
    "boat",
    "car",
    "stay",
    "food",
    "activity",
    "trip",
    "none",
  ]),
  title: z.string().trim().max(120).nullish(),
  from: z.string().trim().max(80).nullish(),
  to: z.string().trim().max(80).nullish(),
  city: z.string().trim().max(80).nullish(),
});
type Reading = z.infer<typeof readingSchema>;

/** What the model makes of an event. It's asked once; `isNew` says that this was that time. */
export async function readingOf(
  db: Db,
  event: TripEvent,
): Promise<{ reading: Reading; isNew: boolean }> {
  const row = await one<{ reading: string }>(db, "SELECT reading FROM trip_events WHERE id = ?", [
    event.key,
  ]);
  if (row) return { reading: JSON.parse(row.reading) as Reading, isNew: false };
  const said = await askForJson(
    `Event: ${event.title}\nFrom: ${event.start}\nTo: ${event.end}\n${event.text.replace(/https?:\/\/\S+/g, "").slice(0, 2000)}`,
    SYSTEM,
  );
  // No answer at all isn't a "none": it's asked again at the next look.
  if (said === undefined) return { reading: { kind: "none" }, isNew: false };
  const answer = readingSchema.safeParse(said);
  const reading: Reading = answer.success ? answer.data : { kind: "none" };
  // A place that the event never names was made up.
  const text = squeeze(event.text);
  for (const field of ["from", "to", "city"] as const) {
    const city = squeeze(reading[field]?.split(",")[0] ?? "");
    if (!city || !text.includes(city)) reading[field] = undefined;
  }
  // "Fly to Denver" doesn't leave from Denver.
  if (reading.from === reading.to) reading.from = undefined;
  await run(db, "INSERT OR REPLACE INTO trip_events (id, reading) VALUES (?, ?)", [
    event.key,
    JSON.stringify(reading),
  ]);
  return { reading, isNew: true };
}

/** An event as a booking. */
export function bookingOf(event: TripEvent, reading: Reading): NewBooking {
  const kind = reading.kind as NewBooking["kind"];
  const travels = TRAVEL.has(kind);
  return {
    kind,
    title: reading.title || event.title,
    start: event.start,
    end: event.end,
    from: (travels && reading.from) || undefined,
    to: (travels && (reading.to || reading.city)) || undefined,
    place: travels ? undefined : event.place,
    city: (!travels && reading.city) || undefined,
    calendar: event.link,
  };
}
