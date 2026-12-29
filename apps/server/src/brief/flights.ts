import type { TripBooking, TripFlight, TripRecord, Watched, WeatherAlert } from "@alfred/shared";
import type { Db } from "../db/client";
import { addDays, isoDate, localParts, parseIsoDate, parseWhen } from "../lib/zoned-time";
import { flightNow } from "../trips/flights";
import { listTrips } from "../trips/store";
import { faaDelays, tripToday } from "../trips/today";
import { airportWeather, alertsFor, skyWord } from "../weather/forecast";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** From when a flight has a live status. */
const WATCHED_HOURS = 48;
/** How an airport is now says nothing about a flight further off. */
const AIRPORT_HOURS = 12;
/** And a stop now only holds up one that leaves soon. */
const STOP_HOURS = 3;
/** The weather this long before or after still holds a flight up. */
const AROUND_MS = 2 * HOUR_MS;
/** A delay from which a day's plans change. */
const LONG_DELAY_MINUTES = 60;
/** Less than this to change planes is a run. */
const SHORT_CHANGE_MINUTES = 45;
/** From when it's told when to leave for the airport. */
const LEAVE_HOURS = 10;
/** After landing there's still a belt to find. */
const LANDED_MS = 2 * HOUR_MS;

const HOLDS_FLIGHTS = /storm|blizzard|\bice\b|snow|hurricane|typhoon|tornado|tropical|wind\b|fog/i;
export const ONLY_AT_SEA = /small craft|marine|gale|surf|rip current|beach|seas\b/i;
const HARD_SKIES = ["snow", "thunderstorms", "freezing rain", "fog"];

const NO_KEY = "The airline's own delays need a FlightAware key, in Settings, Connections";
const NO_AIRPORT = "Alfred doesn't know both airports yet. The flight's page asks which ones";
const NO_TIME = "The booking has no time. Add it on the flight's page";

type Leg = {
  item: Watched;
  trip: TripRecord;
  /** The day it leaves on now. */
  day: string;
  leaves: number;
  lands: number;
  origin?: string;
  destination?: string;
};
type Reason = { text: string; isBad?: boolean };

const list = (items: string[], type: "conjunction" | "disjunction" = "conjunction") =>
  new Intl.ListFormat("en-US", { type }).format(items);
const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const small = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;

const isAround = ({ from, to }: WeatherAlert, at: number) =>
  (!from || Date.parse(from) < at + AROUND_MS) && (!to || Date.parse(to) > at - AROUND_MS);

/** What could hold a flight up at one of its airports, and what couldn't be looked at there. */
async function lookAt(
  flight: TripFlight,
  end: "origin" | "destination",
  at: number,
  leaves: number,
) {
  const airport = flight[end];
  const reasons: Reason[] = [];
  const unknown: string[] = [];
  if (!airport) return { reasons, unknown, isSeen: false };
  const { code, city, country } = airport;
  const left = leaves - Date.now();
  const isUs = country === "US";
  const [weather, alerts, delays] = await Promise.all([
    airportWeather(airport, at),
    isUs ? alertsFor(airport).catch(() => null) : [],
    isUs && left < AIRPORT_HOURS * HOUR_MS ? faaDelays(code).catch(() => null) : [],
  ]);

  const sky = weather.code === undefined ? "" : skyWord(weather.code);
  // The airport's own forecast ends a day ahead. Until then the general one has to do.
  const skies =
    weather.hazards.length || !HARD_SKIES.includes(sky) ? weather.hazards : [`${sky} forecast`];
  const isSeen = weather.code !== undefined || weather.hazards.length > 0;
  if (!isSeen) unknown.push(`the weather at ${code}`);
  if (alerts === null) unknown.push(`weather warnings for ${code}`);
  if (delays === null) unknown.push(`delays at ${code}`);

  for (const alert of alerts ?? []) {
    const { event, until } = alert;
    if (!HOLDS_FLIGHTS.test(event) || ONLY_AT_SEA.test(event) || !isAround(alert, at)) continue;
    const text = `${event} in ${city}${until ? ` until ${until}` : ""}`;
    reasons.push({ text, isBad: /warning/i.test(event) });
  }
  if (skies.length) {
    const verb = end === "origin" ? "leave" : "land";
    reasons.push({ text: `${capital(list(skies).toLowerCase())} in ${city} when you ${verb}` });
  }
  // What holds up the planes going the other way.
  const elsewhere = end === "origin" ? /^(Arrivals|.* to here) / : /^Departures are /;
  for (const delay of delays ?? []) {
    if (elsewhere.test(delay)) continue;
    reasons.push({
      text: `${code} now: ${small(delay.replace("to here", "to it"))}`,
      isBad:
        /airport is closed/.test(delay) || (/stopped/.test(delay) && left < STOP_HOURS * HOUR_MS),
    });
  }
  return { reasons, unknown, isSeen };
}

async function watchFlight(
  db: Db,
  trip: TripRecord,
  booking: TripBooking,
  timezone: string,
): Promise<Leg | null> {
  const now = Date.now();
  const flight = await flightNow(db, booking);
  const { origin, destination, status, isOld = false } = flight;

  const startZone = origin?.timezone ?? timezone;
  const endZone = destination?.timezone ?? timezone;
  const time = (ms: number, timeZone: string) =>
    new Date(ms).toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
  /** With whose clock it is, when that isn't the one on their phone. */
  const clock = (ms: number, timeZone: string, city?: string) =>
    `${time(ms, timeZone)}${city && time(ms, timeZone) !== time(ms, timezone) ? ` ${city} time` : ""}`;
  const hasTime = booking.start.includes("T");
  // Without a time, noon: the day is what matters.
  const booked = parseWhen(hasTime ? booking.start : `${booking.start}T12:00`, startZone).ms;
  const leaves = status?.leaves ? Date.parse(status.leaves) : booked;
  const bookedEnd = booking.end?.includes("T") ? parseWhen(booking.end, endZone).ms : undefined;
  const lands = status?.arrives ? Date.parse(status.arrives) : (bookedEnd ?? leaves + 3 * HOUR_MS);

  const day = isoDate(localParts(leaves, startZone));
  const today = isoDate(localParts(now, timezone));
  const tomorrow = isoDate(addDays(parseIsoDate(today)!, 1));
  const weekday = new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
  });
  const name = day === today ? "Today" : day === tomorrow ? "Tomorrow" : weekday;
  const isTimed = hasTime || Boolean(status);
  const when = isTimed ? `${name} at ${clock(leaves, startZone, origin?.city)}` : name;
  // "Flight to Newark" says where already.
  const where = destination && (flight.number || !/ to /.test(booking.title));
  const title = `${flight.number ?? booking.title}${where ? ` to ${destination.city}` : ""}`;
  const leg = (rest: Pick<Watched, "level" | "says"> & Partial<Watched>): Leg => ({
    item: {
      id: booking.id,
      topic: "Flight",
      title,
      when,
      url: `/trips/${trip.id}/today?day=${day}`,
      reasons: [],
      ...rest,
    },
    trip,
    day,
    leaves,
    lands,
    origin: origin?.code,
    destination: destination?.code,
  });

  const landsAt = clock(lands, endZone, destination?.city);
  switch (status?.state) {
    case "cancelled":
      return leg({
        level: "bad",
        says: "Cancelled. Ask the airline for another flight or your money back.",
        ask: `My flight ${title}, ${small(when)}, is cancelled. What are my options?`,
      });
    case "diverted":
      return leg({
        level: "bad",
        says: "It's going to another airport. The airline and the flight's page know where.",
      });
    case "taxiing":
    case "flying":
      if (now > lands + LANDED_MS) return null;
      return leg({ level: "good", says: `It has left, and lands at ${landsAt}.` });
    case "landed": {
      if (now > lands + LANDED_MS) return null;
      const belt = status.bagBelt ? ` Bags on belt ${status.bagBelt}.` : "";
      return leg({ level: "good", says: `Landed at ${landsAt}.${belt}` });
    }
  }
  if ((!status || isOld) && leaves < now) {
    if (isTimed && now < lands) {
      const says = `It was to leave at ${clock(leaves, startZone)} and land at ${landsAt}. Alfred can't see whether it has.`;
      return leg({ level: "watch", says, note: flight.statusNote ?? NO_KEY });
    }
    // One without a time may still be ahead.
    if (isTimed || day !== today) return null;
  }

  const [from, to] = await Promise.all([
    lookAt(flight, "origin", leaves, leaves),
    lookAt(flight, "destination", lands, leaves),
  ]);
  const reasons = [...from.reasons, ...to.reasons];
  if (status?.state === "delayed") {
    const late = Math.round((leaves - Date.parse(status.scheduledOut ?? "")) / MINUTE_MS);
    const long = late < 100 ? `${late} minutes` : `${Math.round(late / 30) / 2} hours`;
    reasons.unshift({ text: `${long} late so far`, isBad: late >= LONG_DELAY_MINUTES });
  }
  reasons.sort((a, b) => Number(b.isBad ?? false) - Number(a.isBad ?? false));

  const unknown = [...from.unknown, ...to.unknown];
  const seen = [from.isSeen && origin!.code, to.isSeen && destination!.code].filter(
    (c) => c !== false,
  );
  const notes = [
    isOld
      ? `FlightAware doesn't answer. The delay is as it was at ${clock(Date.parse(status!.checkedAt), timezone)}`
      : !status && (flight.statusNote ?? NO_KEY),
    !(origin && destination) && NO_AIRPORT,
    !isTimed && NO_TIME,
    reasons.length > 0 &&
      unknown.length > 0 &&
      `${capital(list(unknown))} couldn't be checked just now`,
  ].filter((note) => note !== false);
  const shared = {
    reasons: reasons.map(({ text }) => text),
    note: notes.length ? `${notes.map((note) => note.replace(/\.$/, "")).join(". ")}.` : undefined,
    ask: `Look at my flight ${title}, ${small(when)}: its status, both airports and the weather. Should I still take it, or change it?`,
  };
  if (reasons.some(({ isBad }) => isBad)) {
    const says = "It may well not leave as planned. Ask the airline what changing it would cost.";
    return leg({ ...shared, level: "bad", says });
  }
  if (reasons.length) {
    return leg({
      ...shared,
      level: "watch",
      says: "It could be late. Look again before you leave.",
    });
  }
  if (!status && !seen.length) {
    const says = "Its status and the weather can't be looked at now. Check with the airline.";
    return leg({ ...shared, level: "watch", says });
  }
  // Calm only when there was nothing it couldn't look at.
  const skies = seen.length ? `no bad weather at ${list(seen, "disjunction")}` : "";
  const calm = !status
    ? `Alfred can't see whether it's on time.${skies && ` There's ${skies}.`}`
    : `${isOld ? "Nothing in its way so far" : "On time"}${skies && `, and ${skies}`}.`;
  const but = unknown.length ? ` ${capital(list(unknown))} couldn't be checked just now.` : "";
  return leg({
    ...shared,
    ask: undefined,
    level: unknown.length || isOld || !status ? "watch" : "good",
    says: `${calm}${but}`,
  });
}

/** When to leave for the airport, or where to go once they're there. */
async function wayThere(db: Db, trip: TripRecord, day: string, id: string, timezone: string) {
  const { next, leaveBy, isThere, connection, flights } = await tripToday(db, trip, day, timezone);
  if (next?.bookingId !== id || connection !== undefined) return "";
  const { status, origin } = flights.find((flight) => flight.bookingId === id) ?? {};
  if (isThere)
    return `You're at ${origin!.code}${status?.gate ? `, and it's gate ${status.gate}` : ""}.`;
  if (!leaveBy) return "";
  const time = new Date(leaveBy).toLocaleTimeString("en-US", {
    timeZone: origin?.timezone ?? timezone,
    hour: "numeric",
    minute: "2-digit",
  });
  const isLate = Date.parse(leaveBy) < Date.now();
  return isLate ? `It's time to go: ${time} was the time to leave.` : `Leave by ${time}.`;
}

/** The flights of the next two days, until they've landed, and what could go wrong with each. */
export async function watchFlights(
  db: Db,
  timezone: string,
): Promise<{ item: Watched; isSoon: boolean; day: string; leaves: number }[]> {
  const now = Date.now();
  const booked = (await listTrips(db)).flatMap((trip) =>
    trip.bookings.flatMap((booking) => {
      if (booking.kind !== "flight") return [];
      const about = parseWhen(booking.start, timezone).ms;
      const isWatched = about < now + WATCHED_HOURS * HOUR_MS && about > now - 36 * HOUR_MS;
      return isWatched ? [watchFlight(db, trip, booking, timezone)] : [];
    }),
  );
  const legs = (await Promise.all(booked)).filter((leg) => leg !== null);
  for (const { item, leaves, trip, day } of legs) {
    if (leaves < now || leaves > now + LEAVE_HOURS * HOUR_MS) continue;
    if (/^Cancelled/.test(item.says ?? "")) continue;
    const way = await wayThere(db, trip, day, item.id, timezone);
    if (way) item.says = `${way} ${item.says}`;
    if (way.startsWith("It's time") && item.level === "good") item.level = "watch";
  }
  // Off one plane and onto the next: a late first one can miss the second.
  for (const next of legs) {
    const before = legs.find(
      (leg) =>
        leg !== next &&
        leg.destination &&
        leg.destination === next.origin &&
        leg.leaves < next.leaves,
    );
    if (!before || next.leaves < now || next.leaves - before.lands > 12 * HOUR_MS) continue;
    const minutes = Math.round((next.leaves - before.lands) / MINUTE_MS);
    if (minutes >= SHORT_CHANGE_MINUTES || /^Cancelled/.test(next.item.says ?? "")) continue;
    const isMissed = minutes <= 0;
    next.item = {
      ...next.item,
      level: isMissed ? "bad" : next.item.level === "bad" ? "bad" : "watch",
      says: isMissed
        ? `You'd land in ${before.destination} after it has left. Ask the airline for a later one.`
        : `Only ${minutes} minutes to change planes in ${before.destination}.`,
    };
  }
  return legs.map(({ item, leaves, day }) => ({
    item,
    isSoon: leaves < now + 24 * HOUR_MS,
    day,
    leaves,
  }));
}
