import type {
  TripAirport,
  TripAirportNow,
  TripBooking,
  TripFlight,
  TripRecord,
  TripToday,
} from "@alfred/shared";
import type { Db } from "../db/client";
import { isoDate, localParts, parseWhen } from "../lib/zoned-time";
import { airportWeather } from "../weather/forecast";
import { flightNow, hasFlightKey } from "./flights";
import { live } from "./live";
import { dayOf, shift, TRAVEL } from "./store";
import { type Destination, driveNow } from "./traffic";

const MINUTE_MS = 60_000;
/** The delays the FAA has announced for a US airport. */
export async function faaDelays(code: string): Promise<string[]> {
  const xml = await live("https://nasstatus.faa.gov/api/airport-status-information", 180);
  const text = (block: string, tag: string) =>
    new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(block)?.[1]?.trim();
  const blocks = (tag: string) =>
    [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))]
      .map((match) => match[1]!)
      .filter((block) => text(block, "ARPT") === code);
  const why = (block: string) => {
    const reason = text(block, "Reason")?.replace(/^WX:/, "").toLowerCase();
    if (!reason || reason === "other") return "";
    return reason.startsWith("tm initiatives") ? " (busy skies)" : ` (${reason})`;
  };
  return [
    ...blocks("Airport").flatMap((block) => {
      const notice = text(block, "Reason")?.toLowerCase() ?? "";
      // Most are closed only to some, such as "clsd to non sked transient ga acft": small planes.
      if (/clsd to\b/.test(notice)) return [];
      if (/clsd dly\b/.test(notice)) return ["The airport closes for part of each day"];
      return ["The FAA says the airport is closed. Check with your airline"];
    }),
    ...blocks("Program").map(
      (block) => `Departures to here are stopped until ${text(block, "End_Time")}${why(block)}`,
    ),
    ...blocks("Ground_Delay").map(
      (block) => `Flights to here are held, by ${text(block, "Avg")} on average${why(block)}`,
    ),
    ...blocks("Delay").map((block) => {
      const type = /Type="(\w+)"/.exec(block)?.[1] === "Arrival" ? "Arrivals" : "Departures";
      return `${type} are ${text(block, "Min")} to ${text(block, "Max")} late${why(block)}`;
    }),
  ];
}

async function airportNow(airport: TripAirport): Promise<TripAirportNow> {
  const now: TripAirportNow = {
    airport,
    delays: [],
    hasDelays: false,
    mapUrl: `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: airport.name })}`,
  };
  if (airport.country !== "US") return now;
  await Promise.all([
    faaDelays(airport.code)
      .then((delays) => Object.assign(now, { delays, hasDelays: true }))
      .catch(() => undefined),
    live(`https://securitywaittimes.com/wp-json/swt/v1/wait?iata=${airport.code}`, 240)
      .then((said) => {
        const wait = JSON.parse(said).airport;
        if (typeof wait?.standard_minutes !== "number" || wait.checkpoint_closed) return;
        now.security = {
          minutes: wait.standard_minutes,
          precheckMinutes: wait.precheck_minutes ?? undefined,
          measured: wait.measurement === "live",
          quietest: wait.quietest_hour ?? undefined,
          updatedAt: `${String(wait.updated_at).replace(" ", "T")}Z`,
          url: wait.url,
        };
      })
      .catch(() => undefined),
  ]);
  return now;
}

const IN_THE_AIR = new Set(["taxiing", "flying", "diverted"]);
/** Less than this to change planes is a run, and with more than this they may leave the airport. */
const SHORT_CHANGE_MINUTES = 45;
const LONG_CHANGE_MS = 6 * 60 * MINUTE_MS;

const leavingOf = ({ status, leavesAt }: TripFlight) =>
  Date.parse(status?.leaves ?? leavesAt ?? "");
const arrivalOf = ({ status, arrivesAt }: TripFlight) =>
  Date.parse(status?.arrives ?? arrivesAt ?? "");

/** The flight that brings them to where this one leaves, also when it lands too late. */
const flightBefore = (flight: TripFlight, flights: TripFlight[]) =>
  flights.find(
    (other) =>
      other !== flight &&
      other.status?.state !== "cancelled" &&
      flight.origin !== undefined &&
      other.destination?.code === flight.origin.code &&
      leavingOf(other) < leavingOf(flight) &&
      leavingOf(flight) - arrivalOf(other) < LONG_CHANGE_MS,
  );

/** What stands in the way today, whatever is next. */
function warningsOf(flights: TripFlight[], zone: string): string[] {
  return flights.flatMap((flight) => {
    const { number, status, origin } = flight;
    const name = number ?? "Your flight";
    if (status?.state === "cancelled") {
      return [`${name} is cancelled. Ask the airline for another flight or your money back.`];
    }
    const leaves = leavingOf(flight);
    if (leaves < Date.now()) {
      const hasLeft = status && !["on-time", "delayed"].includes(status.state);
      const isKnown = hasLeft || (status && !flight.isOld);
      if (isKnown || arrivalOf(flight) < Date.now()) return [];
      const time = new Date(leaves).toLocaleTimeString("en-US", {
        timeZone: origin?.timezone ?? zone,
        hour: "numeric",
        minute: "2-digit",
      });
      return [`${name} was to leave at ${time}. Alfred can't see whether it has.`];
    }
    const before = flightBefore(flight, flights);
    const minutes = before && Math.round((leaves - arrivalOf(before)) / MINUTE_MS);
    if (minutes === undefined || minutes >= SHORT_CHANGE_MINUTES) return [];
    return [
      minutes > 0
        ? `Only ${minutes} minutes to change planes in ${origin!.code}.`
        : `You'd land in ${origin!.code} after ${name} has left. Ask the airline for a later one.`,
    ];
  });
}

/** "Park Ave 1, New York", also when the address has the city in it already. */
const withCity = (place: string, city = "") => (place.includes(city) ? place : `${place}, ${city}`);

/**
 * What the owner needs on a day of a trip, right now. `zone` is the time zone their phone is in.
 */
export async function tripToday(
  db: Db,
  trip: TripRecord,
  day: string,
  zone: string,
): Promise<TripToday> {
  const lands = (booking: TripBooking) => dayOf(booking.end ?? booking.start);
  const dayIn = (iso: string, timeZone: string) => isoDate(localParts(Date.parse(iso), timeZone));
  const near = trip.bookings.filter(
    (b) =>
      b.kind === "flight" && ([day, shift(day, -1)].includes(dayOf(b.start)) || lands(b) === day),
  );
  const flights: TripFlight[] = (
    await Promise.all(near.map((booking) => flightNow(db, booking)))
  ).filter(({ bookingId, origin, status }) => {
    const booking = near.find((b) => b.id === bookingId)!;
    if (dayOf(booking.start) === day || lands(booking) === day) return true;
    // One that's late into the next day leaves on that one.
    return Boolean(status?.leaves && dayIn(status.leaves, origin?.timezone ?? zone) === day);
  });
  const booked = trip.bookings.filter((b) =>
    b.kind === "flight" ? flights.some((f) => f.bookingId === b.id) : dayOf(b.start) === day,
  );
  await Promise.all(
    flights.map(async (flight) => {
      const { origin, destination, status } = flight;
      if (status?.state === "landed" || status?.state === "cancelled") return;
      const leaves = Date.parse(status?.leaves ?? flight.leavesAt ?? "");
      const arrives = Date.parse(status?.arrives ?? flight.arrivesAt ?? "");
      flight.weather = {
        from: origin && leaves > Date.now() ? await airportWeather(origin, leaves) : undefined,
        to: destination && arrives ? await airportWeather(destination, arrives) : undefined,
      };
    }),
  );
  const flightOf = (booking: TripBooking) => flights.find((f) => f.bookingId === booking.id);

  // The next thing to get to. A late flight is still ahead until it has left.
  const ahead = booked.flatMap((booking) => {
    const flight = flightOf(booking);
    if (!booking.start.includes("T")) return [];
    const state = flight?.status?.state;
    if (state && ["cancelled", "flying", "landed", "taxiing", "diverted"].includes(state))
      return [];
    const at =
      flight?.status?.leaves ??
      flight?.leavesAt ??
      new Date(parseWhen(booking.start, zone).ms).toISOString();
    // The hotel is still ahead when its rooms have long been ready.
    const isTonight = booking.kind === "stay" && dayIn(new Date().toISOString(), zone) === day;
    return Date.parse(at) > Date.now() || isTonight ? [{ booking, flight, at }] : [];
  });
  // A hotel's rooms being ready at 3 is no reason to miss the train at 3:15.
  const isStay = ({ booking }: (typeof ahead)[number]) => Number(booking.kind === "stay");
  const [next] = ahead.sort((a, b) => isStay(a) - isStay(b) || a.at.localeCompare(b.at));

  const today: TripToday = {
    day,
    checkedAt: new Date().toISOString(),
    flights,
    hasFlightStatus: await hasFlightKey(db),
    warnings: warningsOf(flights, zone),
  };
  if (!next) return today;
  today.next = { bookingId: next.booking.id, at: next.at };

  const { booking, flight } = next;
  const origin = flight?.origin;
  if (origin) today.airport = await airportNow(origin);

  // Off one plane and onto the next: there's nowhere to drive.
  const before = flight && flightBefore(flight, flights);
  if (before) {
    // Once they've landed, what's left of it counts down.
    today.isThere = before.status
      ? before.status.state === "landed"
      : arrivalOf(before) < Date.now();
    const from = today.isThere ? Date.now() : arrivalOf(before);
    today.connection = Math.round((Date.parse(next.at) - from) / MINUTE_MS);
    return today;
  }

  let to: Destination | undefined;
  if (origin) to = { name: origin.name, point: origin };
  else if (TRAVEL.has(booking.kind)) {
    // Without the airport or station there's no saying where; a flight's page asks for it.
    if (booking.kind !== "flight" && booking.from) {
      to = {
        name: `${booking.from} ${booking.kind} station`,
        address: `${booking.from} ${booking.kind} station`,
      };
    }
  } else if (booking.place || booking.city) {
    const { title, place, city = "" } = booking;
    to = { name: title, address: withCity(place ?? title, city) };
  }

  if (flight) {
    const abroad = origin && flight.destination && origin.country !== flight.destination.country;
    today.leadMinutes = booking.leadMinutes ?? (abroad ? 180 : 120);
  } else today.leadMinutes = booking.leadMinutes ?? (TRAVEL.has(booking.kind) ? 30 : 0);
  const beThere = Date.parse(next.at) - today.leadMinutes * MINUTE_MS;
  // Nobody has to be at a hotel the minute its rooms are ready.
  const isCheckIn = booking.kind === "stay";
  if (!isCheckIn) today.beThereBy = new Date(beThere).toISOString();
  if (!to) return today;

  // Once they've flown, where they are now says nothing about that day. The hotel they wake up in does.
  const travelsFirst = trip.bookings.some((b) => {
    const leaves = parseWhen(b.start, zone).ms;
    return b.id !== booking.id && TRAVEL.has(b.kind) && leaves > Date.now() && leaves < beThere;
  });
  const hotel = trip.bookings.find(
    (b) => b.kind === "stay" && b.place && dayOf(b.start) < day && dayOf(b.end ?? b.start) >= day,
  );
  const from = hotel && { name: hotel.title, address: withCity(hotel.place!, hotel.city) };
  const isUp = flights.some(({ status }) => status && IN_THE_AIR.has(status.state));
  const later = isUp ? "not known yet" : travelsFirst ? (from ?? "not known yet") : undefined;
  today.drive = await driveNow(db, to, later);
  today.isThere = today.drive.isThere;
  // At the hotel there's nothing more to get to.
  if (isCheckIn && today.drive.miles === 0) return { ...today, next: undefined, drive: undefined };
  if (today.drive.minutes !== undefined && !isCheckIn) {
    today.leaveBy = new Date(beThere - today.drive.minutes * MINUTE_MS).toISOString();
  }
  return today;
}
