import type {
  TripAirport,
  TripAirportNow,
  TripBooking,
  TripDrive,
  TripFlight,
  TripRecord,
  TripToday,
} from "@alfred/shared";
import type { Db } from "../db/client";
import { callHome, getHome, HomeError } from "../home/connection";
import { parseWhen } from "../lib/zoned-time";
import { getSetting, SETTING } from "../settings/store";
import { milesBetween } from "./airports";
import { clockIn } from "./calendar";
import { flightNow, hasFlightKey } from "./flights";
import { live } from "./live";
import { dayOf, TRAVEL } from "./store";

const MINUTE_MS = 60_000;
/** Farther than this isn't a drive, it's another trip. */
const MAX_DRIVE_MILES = 400;

/** A place to drive from or to: what to call it, and what a map understands. */
type Spot = { name: string; at: string; latitude?: number; longitude?: number };

const spotOf = (airport: TripAirport): Spot => ({
  name: airport.name,
  at: `${airport.latitude},${airport.longitude}`,
  latitude: airport.latitude,
  longitude: airport.longitude,
});

/** Where the owner lives: what they told Alfred, or else Home Assistant's own place. */
async function homeSpot(db: Db): Promise<Spot | undefined> {
  const said = await getSetting<{ address: string }>(db, SETTING.tripsHome);
  if (said?.address) return { name: "home", at: said.address };
  const home = await getHome(db);
  if (!home) return undefined;
  try {
    const zone = (await (await callHome(home, "/api/states/zone.home")).json()) as {
      attributes?: { latitude?: number; longitude?: number };
    };
    const { latitude, longitude } = zone.attributes ?? {};
    if (latitude === undefined || longitude === undefined) return undefined;
    return { name: "home", at: `${latitude},${longitude}`, latitude, longitude };
  } catch {
    return undefined;
  }
}

const WAZE_REGIONS: Record<string, string> = { US: "us", CA: "na", MX: "na", IL: "il", AU: "au" };

/** The drive with today's traffic, from Waze through Home Assistant, and a map to drive by. */
async function driveNow(db: Db, from: Spot, to: Spot, country = "US"): Promise<TripDrive> {
  const params = new URLSearchParams({
    api: "1",
    // Google Maps starts from where the phone is when no origin is given.
    destination: to.at,
    travelmode: "driving",
  });
  const drive: TripDrive = {
    from: from.name,
    to: to.name,
    navigateUrl: `https://www.google.com/maps/dir/?${params}`,
  };
  if (from.latitude !== undefined && to.latitude !== undefined) {
    const miles = milesBetween(from as Required<Spot>, to as Required<Spot>);
    if (miles > MAX_DRIVE_MILES) {
      return { ...drive, note: `That's ${Math.round(miles)} miles from ${from.name}.` };
    }
  }
  const home = await getHome(db);
  if (!home) return { ...drive, note: "Connect Home Assistant in Settings to see the traffic." };
  const routes = async (realtime: boolean) => {
    const response = await callHome(
      home,
      "/api/services/waze_travel_time/get_travel_times?return_response",
      {
        method: "POST",
        body: {
          origin: from.at,
          destination: to.at,
          region: WAZE_REGIONS[country] ?? "eu",
          units: "imperial",
          realtime,
        },
      },
    );
    const said = (await response.json()) as {
      service_response?: { routes?: { duration: number; distance: number; name?: string }[] };
    };
    return (said.service_response?.routes ?? []).sort((a, b) => a.duration - b.duration)[0];
  };
  try {
    const [now, usual] = await Promise.all([routes(true), routes(false)]);
    if (!now) return { ...drive, note: "Waze found no way there by car." };
    return {
      ...drive,
      minutes: Math.round(now.duration),
      usualMinutes: usual && Math.round(usual.duration),
      miles: Math.round(now.distance),
      road: now.name,
    };
  } catch (error) {
    const missing = error instanceof HomeError && /not found|bad request|400/i.test(error.message);
    return {
      ...drive,
      note: missing
        ? "To see the traffic, add the Waze Travel Time integration in Home Assistant."
        : `Alfred couldn't get the traffic: ${(error as Error).message}`,
    };
  }
}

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

/**
 * What the owner needs on a day of a trip, right now. `zone` is the time zone their phone is in,
 * and `here` where it is, as "41.88,-87.63", when they've shared it.
 */
export async function tripToday(
  db: Db,
  trip: TripRecord,
  day: string,
  zone: string,
  here?: string,
): Promise<TripToday> {
  const lands = (booking: TripBooking) => dayOf(booking.end ?? booking.start);
  const booked = trip.bookings.filter(
    (b) => dayOf(b.start) === day || (b.kind === "flight" && lands(b) === day),
  );
  const flights: TripFlight[] = await Promise.all(
    booked.filter((b) => b.kind === "flight").map((booking) => flightNow(db, booking)),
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
  const [next] = ahead.sort((a, b) => a.at.localeCompare(b.at));

  const home = await homeSpot(db);
  const today: TripToday = {
    day,
    checkedAt: new Date().toISOString(),
    flights,
    hasFlightStatus: await hasFlightKey(db),
    hasHome: Boolean(home),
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

  let to: Spot | undefined;
  if (origin) to = spotOf(origin);
  else if (TRAVEL.has(booking.kind)) {
    // Without the airport or station there's no saying where; a flight's page asks for it.
    if (booking.kind !== "flight" && booking.from) {
      to = {
        name: `${booking.from} ${booking.kind} station`,
        at: `${booking.from} ${booking.kind} station`,
      };
    }
  } else if (booking.place || booking.city) {
    const { title, place, city = "" } = booking;
    const address = place && !place.includes(city) ? `${place}, ${city}` : (place ?? city);
    to = { name: title, at: place ? address : `${title}, ${city}` };
  }

  if (flight) {
    const abroad = origin && flight.destination && origin.country !== flight.destination.country;
    today.leadMinutes = booking.leadMinutes ?? (abroad ? 180 : 120);
  } else today.leadMinutes = booking.leadMinutes ?? (TRAVEL.has(booking.kind) ? 30 : 0);
  const beThere = Date.parse(next.at) - today.leadMinutes * MINUTE_MS;
  today.beThereBy = new Date(beThere).toISOString();
  if (!to) return today;

  // From where the phone is, or last night's bed, or home.
  const clock = clockIn(Date.now(), zone);
  const until = clock.startsWith(day) ? clock : day;
  const stay = trip.bookings.find(
    (b) => b.kind === "stay" && b.id !== booking.id && b.start < until && day <= lands(b),
  );
  let from = home;
  if (stay) {
    from = {
      name: stay.title,
      at: [stay.place ?? stay.title, stay.city].filter(Boolean).join(", "),
    };
  }
  if (here) {
    const [latitude, longitude] = here.split(",").map(Number);
    from = { name: "where you are", at: here, latitude, longitude };
  }
  if (!from) return today;
  today.drive = await driveNow(db, from, to, origin?.country);
  if (today.drive.minutes !== undefined) {
    today.leaveBy = new Date(beThere - today.drive.minutes * MINUTE_MS).toISOString();
  }
  return today;
}
