import type {
  TripAirport,
  TripAirportNow,
  TripBooking,
  TripFlight,
  TripRecord,
  TripToday,
} from "@alfred/shared";
import type { Db } from "../db/client";
import { parseWhen } from "../lib/zoned-time";
import { airportWeather } from "../weather/forecast";
import { flightNow, hasFlightKey } from "./flights";
import { live } from "./live";
import { dayOf, TRAVEL } from "./store";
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
  const booked = trip.bookings.filter(
    (b) => dayOf(b.start) === day || (b.kind === "flight" && lands(b) === day),
  );
  const flights: TripFlight[] = await Promise.all(
    booked.filter((b) => b.kind === "flight").map((booking) => flightNow(db, booking)),
  );
  await Promise.all(
    flights.map(async (flight) => {
      const { origin, destination, status } = flight;
      if (status?.state === "landed" || status?.state === "cancelled") return;
      const leaves = Date.parse(status?.leaves ?? flight.leavesAt ?? "");
      const booking = booked.find((b) => b.id === flight.bookingId)!;
      const end = booking.end?.includes("T") ? booking.end : undefined;
      const arrives = status?.arrives
        ? Date.parse(status.arrives)
        : end && destination && parseWhen(end, destination.timezone).ms;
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
    return Date.parse(at) > Date.now() ? [{ booking, flight, at }] : [];
  });
  // A hotel's rooms being ready at 3 is no reason to miss the train at 3:15.
  const isStay = ({ booking }: (typeof ahead)[number]) => Number(booking.kind === "stay");
  const [next] = ahead.sort((a, b) => isStay(a) - isStay(b) || a.at.localeCompare(b.at));

  const today: TripToday = {
    day,
    checkedAt: new Date().toISOString(),
    flights,
    hasFlightStatus: await hasFlightKey(db),
  };
  if (!next) return today;
  today.next = { bookingId: next.booking.id, at: next.at };

  const { booking, flight } = next;
  const origin = flight?.origin;
  if (origin) today.airport = await airportNow(origin);

  // Off one plane and onto the next: there's nowhere to drive.
  const before = flights
    .filter((f) => f !== flight && f.destination?.code === origin?.code && origin)
    .map((f) => {
      const arriving = trip.bookings.find((b) => b.id === f.bookingId)!;
      if (f.status?.arrives) return Date.parse(f.status.arrives);
      const end = arriving.end?.includes("T") ? arriving.end : undefined;
      return end ? parseWhen(end, origin!.timezone).ms : Number.NaN;
    })
    .find((arrives) => arrives < Date.parse(next.at));
  if (before) {
    today.connection = Math.round((Date.parse(next.at) - before) / MINUTE_MS);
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
  today.drive = await driveNow(db, to, travelsFirst ? (from ?? "not known yet") : undefined);
  if (today.drive.minutes !== undefined && !isCheckIn) {
    today.leaveBy = new Date(beThere - today.drive.minutes * MINUTE_MS).toISOString();
  }
  return today;
}
