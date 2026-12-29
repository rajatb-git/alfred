import type { TripBooking, TripItem, TripRecord } from "@alfred/shared";
import {
  CloudFogIcon,
  CloudIcon,
  CloudLightningIcon,
  CloudRainIcon,
  CloudSnowIcon,
  CloudSunIcon,
  SunIcon,
} from "lucide-react";

// Midday, so a day is the same day on any clock.
export const asDate = (day: string) => new Date(`${day.slice(0, 10)}T12:00:00`);

export const isoDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const daysBetween = (from: string, to: string) =>
  Math.round((asDate(to).getTime() - asDate(from).getTime()) / 86_400_000);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "Jun 2 to 9, 2027, 7 nights", as the browser writes dates. */
export function dateRange({ startsOn, endsOn }: Pick<TripRecord, "startsOn" | "endsOn">): string {
  const range = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).formatRange(asDate(startsOn), asDate(endsOn));
  const nights = daysBetween(startsOn, endsOn);
  return nights ? `${range}, ${plural(nights, "night")}` : range;
}

/** "In 40 days", "Tomorrow", "Day 2 of 7" or "Over". */
export function countdown(
  { startsOn, endsOn }: Pick<TripRecord, "startsOn" | "endsOn">,
  now = new Date(),
): string {
  const today = isoDay(now);
  const left = daysBetween(today, startsOn);
  if (left > 1) return `In ${left} days`;
  if (left === 1) return "Tomorrow";
  if (today > endsOn) return "Over";
  return `Day ${1 - left} of ${daysBetween(startsOn, endsOn) + 1}`;
}

/** Every day of a trip, as 2027-06-02. */
export function daysOf({ startsOn, endsOn }: Pick<TripRecord, "startsOn" | "endsOn">): string[] {
  return Array.from({ length: Math.min(daysBetween(startsOn, endsOn) + 1, 60) }, (_, i) => {
    const day = asDate(startsOn);
    day.setDate(day.getDate() + i);
    return isoDay(day);
  });
}

export type DayEntry =
  | { type: "booking"; time?: string; booking: TripBooking }
  | { type: "checkout"; time?: string; booking: TripBooking }
  | { type: "idea"; time?: undefined; idea: TripItem };

/** What a day holds, in order: what has no time comes first, and ideas last. */
export function entriesFor(trip: Pick<TripRecord, "bookings" | "page">, day: string): DayEntry[] {
  const entries: DayEntry[] = [];
  for (const booking of trip.bookings) {
    if (booking.start.startsWith(day)) {
      entries.push({ type: "booking", time: booking.start.slice(11) || undefined, booking });
    }
    // A stay or a car also has the day it's given back.
    const returns = booking.kind === "stay" || booking.kind === "car";
    if (returns && booking.end?.startsWith(day) && !booking.start.startsWith(day)) {
      entries.push({ type: "checkout", time: booking.end.slice(11) || undefined, booking });
    }
  }
  entries.sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
  const ideas = trip.page.sections
    .filter((section) => section.kind === "plan")
    .flatMap((section) => section.items ?? [])
    .filter((item) => item.day === day);
  return [...entries, ...ideas.map((idea) => ({ type: "idea" as const, idea }))];
}

/** "9:40 AM" for "09:40", as the browser writes times. */
const TRAVELS = ["flight", "train", "bus", "boat"];

/**
 * What a trip still misses, by day: a night with nowhere to stay, once one is booked, and a way
 * back, once there's a way there.
 */
export function gapsIn(trip: Pick<TripRecord, "bookings" | "startsOn" | "endsOn">) {
  const gaps: Record<string, string> = {};
  const covers = ({ start, end = start }: TripBooking, night: string) =>
    start.slice(0, 10) <= night && end.slice(0, 10) > night;
  const legs = trip.bookings
    .filter(({ kind }) => TRAVELS.includes(kind))
    .toSorted((a, b) => a.start.localeCompare(b.start));
  if (trip.bookings.some(({ kind }) => kind === "stay")) {
    for (const night of daysOf(trip).slice(0, -1)) {
      // A night flight is a place to sleep too.
      const sleeps = trip.bookings.some((b) => b.kind !== "car" && covers(b, night));
      const isAway = !legs.length || legs[0]!.start.slice(0, 10) <= night;
      if (!sleeps && isAway) gaps[night] = "Nowhere to stay this night yet";
    }
  }
  // With a change of planes, the way there is more than one leg.
  const [first, last] = [legs[0], legs.at(-1)].map((leg) => leg?.start.slice(0, 10));
  const isOnlyThere = first && last && Date.parse(last) - Date.parse(first) <= 86_400_000;
  if (isOnlyThere && trip.endsOn > last) {
    gaps[trip.endsOn] = "No way back booked yet";
  }
  return gaps;
}

export const clock = (time: string) =>
  new Date(`2000-01-01T${time}`).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });

const FAHRENHEIT = /-(US|BS|BZ|KY|LR|PW|FM|MH)\b/i;

/** A temperature as it's read where the browser is from. */
export const degrees = (celsius: number, language = navigator.language) =>
  `${FAHRENHEIT.test(language) ? Math.round((celsius * 9) / 5 + 32) : celsius}°`;

export const mapUrl = (place: string) =>
  `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: place })}`;

/** "5:40 PM" at an instant, on the clock of a place. */
export const timeAt = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone });

/** The day an instant is on in a place, as 2027-06-02. */
export const dayAt = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleDateString("sv-SE", { timeZone });

export const weekdayAt = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleDateString(undefined, { timeZone, weekday: "long" });

/** "45 min", "2 h" or "2 h 5 min". */
export function span(minutes: number): string {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** The WMO weather codes that Open-Meteo uses, as a picture and a word. */
export function skyOf(code: number) {
  if (code === 0) return { Icon: SunIcon, word: "Clear" };
  if (code <= 2) return { Icon: CloudSunIcon, word: "Some sun" };
  if (code === 3) return { Icon: CloudIcon, word: "Cloudy" };
  if (code <= 48) return { Icon: CloudFogIcon, word: "Fog" };
  if (code >= 95) return { Icon: CloudLightningIcon, word: "Storms" };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { Icon: CloudSnowIcon, word: "Snow" };
  }
  return { Icon: CloudRainIcon, word: "Rain" };
}
