import type { TripAirport } from "@alfred/shared";
import data from "./airports.json" with { type: "json" };

/**
 * Every airport with scheduled flights: name, city, country, place, time zone and ICAO code. Made from
 * OurAirports (public domain), with time zones from mwgg/Airports (MIT).
 */
const AIRPORTS = data as unknown as Record<
  string,
  [string, string, string, number, number, string, string]
>;

export function airportOf(code: string | undefined): TripAirport | undefined {
  const row = code ? AIRPORTS[code.toUpperCase()] : undefined;
  if (!row) return undefined;
  const [name, city, country, latitude, longitude, timezone, icao] = row;
  const place = { latitude, longitude, timezone, ...(icao ? { icao } : {}) };
  return { code: code!.toUpperCase(), name, city, country, ...place };
}

/** Farther than this it isn't the city's own. */
const MOST_MILES = 60;

/**
 * The airports of a city, by its name. Dallas has Love Field, and DFW too, which is listed under
 * "Dallas-Fort Worth".
 */
function airportsAt(place: string): TripAirport[] {
  const city = place.split(",")[0]!.trim().toLowerCase();
  if (!city) return [];
  const codes = Object.keys(AIRPORTS);
  const own = codes.filter((code) => AIRPORTS[code]![1].toLowerCase() === city).map(airportOf);
  const near = codes
    .filter((code) => AIRPORTS[code]![0].toLowerCase().startsWith(`${city} `))
    .map(airportOf)
    .filter((airport) => own.some((one) => milesBetween(one!, airport!) < MOST_MILES));
  const all = new Map([...own, ...near].map((airport) => [airport!.code, airport!]));
  // Narita has a name of its own.
  if (city === "tokyo") all.set("NRT", airportOf("NRT")!);
  return [...all.values()];
}

/** The airport in a booking's "Chicago, IL (ORD)", or of a city that has only one. */
export function airportIn(place = ""): TripAirport | undefined {
  const code = /\(([A-Z]{3})\)/.exec(place)?.[1] ?? /^\s*([A-Z]{3})\s*$/.exec(place)?.[1];
  if (code) return airportOf(code);
  const there = airportsAt(place);
  return there.length === 1 ? there[0] : undefined;
}

/** The clock in a city, also when it isn't known which of its airports it is. */
export const zoneIn = (place = ""): string | undefined =>
  airportIn(place)?.timezone ?? airportsAt(place)[0]?.timezone;

type Point = { latitude: number; longitude: number };

export function milesBetween(a: Point, b: Point): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 3959 * Math.asin(Math.sqrt(h));
}
