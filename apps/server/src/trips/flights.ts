import type { TripBooking, TripFlight } from "@alfred/shared";
import { seal, unseal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { DAY_MS, isoDate, localParts, parseWhen } from "../lib/zoned-time";
import { deleteSetting, getSetting, SETTING, setSetting } from "../settings/store";
import { airportIn, airportOf, milesBetween, zoneIn } from "./airports";
import { LiveError, live } from "./live";

const AEROAPI = "https://aeroapi.flightaware.com/aeroapi";
/** Each look at a flight costs a little of the free amount, so it's kept for five minutes. */
const STATUS_SECONDS = 300;
const PLANE_SECONDS = 20;
const HOUR_MS = 3_600_000;
const LATE_MS = 15 * 60_000;

/** Saves the FlightAware key once it works. Gives back what's wrong with it, if anything. */
export async function saveFlightKey(db: Db, key: string): Promise<string | undefined> {
  try {
    await live(`${AEROAPI}/account/usage`, 0, { "x-apikey": key });
  } catch (error) {
    if (!(error instanceof LiveError)) return "Alfred couldn't reach FlightAware. Try again.";
    if ([401, 403].includes(error.status)) {
      return "FlightAware turned the key down. Copy it again from your AeroAPI account.";
    }
    return `FlightAware didn't answer as expected. ${error.message}`;
  }
  await setSetting(db, SETTING.flightStatus, { key: seal(key) });
  return undefined;
}

export const hasFlightKey = async (db: Db): Promise<boolean> =>
  Boolean(await getSetting(db, SETTING.flightStatus));

export const removeFlightKey = (db: Db) => deleteSetting(db, SETTING.flightStatus);

/** The airline and number in a booking's title, such as "UA1892" or "Flight TP 202". */
export function flightNumber(title: string): { airline: string; number: string } | undefined {
  const found = /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b/.exec(title);
  return found ? { airline: found[1]!, number: found[2]! } : undefined;
}

type Airline = { name: string; icao: string; iata: string };

async function airlineOf(iata: string): Promise<Airline | undefined> {
  try {
    const said = JSON.parse(await live(`https://api.adsbdb.com/v0/airline/${iata}`, 86_400));
    return (said.response as Airline[]).find((airline) => airline.icao && airline.iata === iata);
  } catch {
    return undefined;
  }
}

/** Airlines' own pages, for the ones checked; a search finds the rest. */
const AIRLINE_PAGES: Record<string, { checkIn?: string; manage: string }> = {
  AA: { manage: "https://www.aa.com/reservation/view/find-your-reservation" },
  AS: { manage: "https://www.alaskaair.com/booking/reservation-lookup" },
  B6: { manage: "https://www.jetblue.com/manage-trips" },
  UA: {
    checkIn: "https://www.united.com/en/us/checkin",
    manage: "https://www.united.com/en/us/mytrips",
  },
  WN: {
    checkIn: "https://www.southwest.com/air/check-in/",
    manage: "https://www.southwest.com/air/manage-reservation/",
  },
};

type AeroFlight = {
  registration?: string | null;
  cancelled?: boolean;
  diverted?: boolean;
  scheduled_out?: string | null;
  estimated_out?: string | null;
  actual_out?: string | null;
  actual_off?: string | null;
  scheduled_in?: string | null;
  estimated_in?: string | null;
  actual_in?: string | null;
  actual_on?: string | null;
  terminal_origin?: string | null;
  gate_origin?: string | null;
  terminal_destination?: string | null;
  gate_destination?: string | null;
  baggage_claim?: string | null;
  origin?: { code_iata?: string | null } | null;
  destination?: { code_iata?: string | null } | null;
};

function statusOf(flight: AeroFlight): NonNullable<TripFlight["status"]> {
  const leaves = flight.actual_out ?? flight.estimated_out ?? flight.scheduled_out ?? undefined;
  const late =
    leaves && flight.scheduled_out && Date.parse(leaves) - Date.parse(flight.scheduled_out);
  let state: NonNullable<TripFlight["status"]>["state"] = "on-time";
  if (flight.cancelled) state = "cancelled";
  else if (flight.actual_in || flight.actual_on) state = "landed";
  else if (flight.diverted) state = "diverted";
  else if (flight.actual_off) state = "flying";
  else if (flight.actual_out) state = "taxiing";
  else if (late && late >= LATE_MS) state = "delayed";
  return {
    state,
    scheduledOut: flight.scheduled_out ?? undefined,
    leaves,
    scheduledIn: flight.scheduled_in ?? undefined,
    arrives: flight.actual_in ?? flight.estimated_in ?? flight.scheduled_in ?? undefined,
    terminal: flight.terminal_origin ?? undefined,
    gate: flight.gate_origin ?? undefined,
    arrivalTerminal: flight.terminal_destination ?? undefined,
    arrivalGate: flight.gate_destination ?? undefined,
    bagBelt: flight.baggage_claim ?? undefined,
    checkedAt: new Date().toISOString(),
  };
}

/** How long a status that was seen still counts when FlightAware doesn't answer. */
const STATUS_KEPT_MS = 6 * HOUR_MS;
type Seen = Pick<TripFlight, "status" | "origin" | "destination">;
/** What was last known of each flight. */
const lastSeen = new Map<string, Seen>();

/** Where a plane is, when a receiver hears it in the air. */
async function planeAt(query: string) {
  try {
    const said = JSON.parse(await live(`https://api.adsb.lol/v2/${query}`, PLANE_SECONDS));
    const plane = said.ac?.[0];
    if (typeof plane?.lat !== "number" || plane.alt_baro === "ground") return undefined;
    return {
      latitude: plane.lat as number,
      longitude: plane.lon as number,
      altitudeFeet: typeof plane.alt_baro === "number" ? plane.alt_baro : undefined,
      speedMph: typeof plane.gs === "number" ? Math.round(plane.gs * 1.151) : undefined,
      seenAt: new Date(said.now - (plane.seen_pos ?? 0) * 1000).toISOString(),
    };
  } catch {
    return undefined;
  }
}

/** Everything that's known about a booked flight right now. */
export async function flightNow(db: Db, booking: TripBooking): Promise<TripFlight> {
  const found = flightNumber(booking.title);
  const flight: TripFlight = {
    bookingId: booking.id,
    origin: airportIn(booking.from),
    destination: airportIn(booking.to),
  };
  const search = (words: string) =>
    `https://www.google.com/search?${new URLSearchParams({ q: words })}`;
  const airline = found && (await airlineOf(found.airline));
  if (found) {
    flight.number = `${found.airline} ${found.number}`;
    flight.airline = airline?.name;
    const pages = AIRLINE_PAGES[found.airline];
    const name = airline?.name ?? found.airline;
    flight.checkInUrl = pages?.checkIn ?? search(`${name} online check-in`);
    flight.manageUrl = pages?.manage ?? search(`${name} manage booking add bags`);
    flight.trackUrl = `https://www.flightaware.com/live/flight/${airline?.icao ?? found.airline}${found.number}`;
  }
  const hasTime = booking.start.includes("T");
  const leaves =
    flight.origin && hasTime ? parseWhen(booking.start, flight.origin.timezone).ms : undefined;
  if (leaves) flight.leavesAt = new Date(leaves).toISOString();
  if (flight.destination && booking.end?.includes("T")) {
    const { ms } = parseWhen(booking.end, flight.destination.timezone);
    flight.arrivesAt = new Date(ms).toISOString();
  }

  let registration: string | undefined;
  const saved = await getSetting<{ key: string }>(db, SETTING.flightStatus);
  if (!found)
    flight.statusNote = "The booking has no flight number, so its status can't be checked.";
  else if (saved) {
    // Without a time, noon: the day is what matters. "Chicago" has a clock without its airport.
    const bookedDay = booking.start.slice(0, 10);
    const zone = flight.origin?.timezone ?? zoneIn(booking.from) ?? "UTC";
    const about = parseWhen(hasTime ? booking.start : `${bookedDay}T12:00`, zone).ms;
    const key = `${booking.id} ${booking.title} ${booking.start}`;
    if (about > Date.now() + 2 * DAY_MS) {
      flight.statusNote = "Live status starts two days before the flight.";
    } else {
      const ident = `${airline?.icao ?? found.airline}${found.number}`;
      const day = (ms: number) => new Date(Math.floor(ms / HOUR_MS) * HOUR_MS).toISOString();
      const query = new URLSearchParams({
        ident_type: "designator",
        start: day(about - 14 * HOUR_MS),
        end: day(Math.min(about + 14 * HOUR_MS, Date.now() + 2 * DAY_MS - HOUR_MS)),
      });
      try {
        const said = JSON.parse(
          await live(`${AEROAPI}/flights/${ident}?${query}`, STATUS_SECONDS, {
            "x-apikey": unseal(saved.key),
          }),
        );
        if (!Array.isArray(said.flights)) throw new Error("FlightAware's answer has no flights.");
        const flights = said.flights as AeroFlight[];
        const gap = (item: AeroFlight) => Math.abs(Date.parse(item.scheduled_out ?? "") - about);
        // One that flies every day has yesterday's within reach too.
        const isOtherDay = ({ origin, scheduled_out }: AeroFlight) => {
          const from = airportOf(origin?.code_iata ?? undefined)?.timezone ?? zone;
          const day = scheduled_out && isoDate(localParts(Date.parse(scheduled_out), from));
          return Number(day !== bookedDay);
        };
        // The same number can fly two legs a day, so it has to leave from the right place.
        const mine = flights
          .filter((item) => !flight.origin || item.origin?.code_iata === flight.origin.code)
          .sort((a, b) => isOtherDay(a) - isOtherDay(b) || gap(a) - gap(b))[0];
        if (mine) {
          flight.status = statusOf(mine);
          flight.origin ??= airportOf(mine.origin?.code_iata ?? undefined);
          // The airline knows better than a name in the booking.
          flight.destination =
            airportOf(mine.destination?.code_iata ?? undefined) ?? flight.destination;
          registration = mine.registration ?? undefined;
          const { status, origin, destination } = flight;
          lastSeen.set(key, { status, origin, destination });
        } else {
          const from = flight.origin ? ` from ${flight.origin.code}` : "";
          flight.statusNote = `FlightAware has no ${flight.number}${from} that day. Check the number with the airline.`;
        }
      } catch (error) {
        const refused = error instanceof LiveError && [401, 403].includes(error.status);
        flight.statusNote = refused
          ? "FlightAware turned the key down. Check it in Settings, Connections."
          : "FlightAware couldn't be reached just now.";
        const seen = lastSeen.get(key);
        if (seen && Date.now() - Date.parse(seen.status!.checkedAt) < STATUS_KEPT_MS) {
          Object.assign(flight, seen, { isOld: true });
        }
      }
    }
  }

  const { origin, destination, status } = flight;
  const start = status?.leaves ? Date.parse(status.leaves) : leaves;
  const over = status?.state === "landed" || status?.state === "cancelled";
  const flightTime = origin && destination ? milesBetween(origin, destination) / 450 + 2 : 12;
  const near =
    start && Date.now() > start - 4 * HOUR_MS && Date.now() < start + flightTime * HOUR_MS;
  if (found && near && !over && origin && destination) {
    const gone = status ? status.state === "flying" : Date.now() > start;
    // Before it leaves, only the plane's own mark finds it, as its flight number is another one.
    const query = registration
      ? `reg/${registration}`
      : gone && `callsign/${airline?.icao ?? found.airline}${found.number}`;
    const plane = query && (await planeAt(query));
    const whole = milesBetween(origin, destination);
    // Without a key the same number may be flying another leg; a plane far off the way isn't theirs.
    const astray =
      gone &&
      plane &&
      milesBetween(plane, origin) + milesBetween(plane, destination) > whole * 1.4 + 100;
    if (plane && !astray) {
      const { latitude: _, longitude: __, ...shown } = plane;
      const milesToGo = Math.round(milesBetween(plane, gone ? destination : origin));
      const percent = Math.round(Math.max(0, Math.min(1, 1 - milesToGo / whole)) * 100);
      flight.plane = { ...shown, inbound: !gone, milesToGo, ...(gone ? { percent } : {}) };
    }
  }
  return flight;
}
