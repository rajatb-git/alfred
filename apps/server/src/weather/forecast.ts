import type { AirportWeather, TripAirport, WeatherAlert } from "@alfred/shared";
import { clockIn } from "../trips/calendar";
import { LiveError, live } from "../trips/live";

export type Point = { latitude: number; longitude: number };

/** Open-Meteo's forecast. Times are on the clock there, degrees Celsius and wind in km/h. */
export type Forecast = {
  current: {
    time: string;
    temperature_2m: number;
    apparent_temperature: number;
    weather_code: number;
    wind_speed_10m: number;
    wind_gusts_10m: number;
  };
  hourly: {
    time: string[];
    temperature_2m: (number | null)[];
    weather_code: (number | null)[];
    precipitation_probability: (number | null)[];
  };
  daily: {
    time: string[];
    temperature_2m_max: (number | null)[];
    temperature_2m_min: (number | null)[];
    weather_code: (number | null)[];
    precipitation_probability_max: (number | null)[];
    wind_gusts_10m_max: (number | null)[];
    sunrise: string[];
    sunset: string[];
  };
};

/** The forecast for a place, two weeks ahead. Free, and it needs no key. */
export async function forecastFor({ latitude, longitude }: Point): Promise<Forecast> {
  const params = new URLSearchParams({
    // About a kilometre is as near as a forecast gets, and as much as it needs to know.
    latitude: latitude.toFixed(2),
    longitude: longitude.toFixed(2),
    timezone: "auto",
    forecast_days: "15",
    current: "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_gusts_10m",
    hourly: "temperature_2m,weather_code,precipitation_probability",
    daily:
      "temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max,wind_gusts_10m_max,sunrise,sunset",
  });
  return JSON.parse(await live(`https://api.open-meteo.com/v1/forecast?${params}`, 900));
}

/** The word for a WMO weather code, which Open-Meteo uses. */
export function skyWord(code: number): string {
  if (code === 0) return "clear";
  if (code <= 2) return "partly cloudy";
  if (code === 3) return "cloudy";
  if (code <= 48) return "fog";
  if (code <= 55) return "drizzle";
  if (code === 56 || code === 57 || code === 66 || code === 67) return "freezing rain";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 95) return "thunderstorms";
  return "rain";
}

/** "Wednesday 3:00 PM" for a local time such as "2026-12-23T15:00", whatever follows it. */
export const sayTime = (local: string) =>
  new Date(`${local.slice(0, 16)}Z`).toLocaleString("en-US", {
    timeZone: "UTC",
    weekday: "long",
    hour: "numeric",
    minute: "2-digit",
  });

/** The US National Weather Service's alerts for a place, or undefined where it doesn't cover. */
export async function alertsFor({
  latitude,
  longitude,
}: Point): Promise<WeatherAlert[] | undefined> {
  const point = `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
  try {
    // A tornado warning lasts half an hour, so the answer is kept for only two minutes.
    const said = JSON.parse(
      await live(`https://api.weather.gov/alerts/active?point=${point}`, 120),
    );
    type Properties = {
      event: string;
      onset?: string | null;
      ends?: string | null;
      expires?: string | null;
      instruction?: string | null;
    };
    return (said.features as { properties: Properties }[]).map(({ properties }) => {
      const { event, onset, ends, expires, instruction } = properties;
      const until = ends ?? expires;
      return {
        event,
        until: until ? sayTime(until) : undefined,
        from: onset ?? undefined,
        to: until ?? undefined,
        advice: instruction?.replace(/\s+/g, " ").trim().slice(0, 300) || undefined,
      };
    });
  } catch (error) {
    if (error instanceof LiveError && [400, 404].includes(error.status)) return undefined;
    throw error;
  }
}

type AirportPeriod = {
  timeFrom: number;
  timeTo: number;
  fcstChange?: string | null;
  wgst?: number | null;
  visib?: string | number | null;
  vertVis?: number | null;
  wxString?: string | null;
  clouds?: { cover: string; base: number | null }[];
};

/** What a period of an airport's forecast has that holds flights up. */
function hazardsIn(period: AirportPeriod): string[] {
  const sky = period.wxString ?? "";
  const ceiling = (period.clouds ?? []).find(({ cover }) => /BKN|OVC|OVX/.test(cover))?.base;
  const isLow =
    Number.parseFloat(String(period.visib ?? "9")) < 3 ||
    (ceiling ?? 9999) < 1000 ||
    period.vertVis != null;
  const gusts = Math.round((period.wgst ?? 0) * 1.151);
  return [
    /TS/.test(sky) && "Thunderstorms",
    /FZ(RA|DZ)/.test(sky) && "Freezing rain",
    /SN|SG|PL/.test(sky) && "Snow",
    isLow && "Low clouds or fog",
    gusts >= 35 && `Gusts to ${gusts} mph`,
  ].filter((word) => word !== false);
}

async function airportPeriods(icao: string): Promise<AirportPeriod[]> {
  const url = `https://aviationweather.gov/api/data/taf?ids=${icao}&format=json`;
  const said = await live(url, 600);
  // An airport with no forecast of its own gets an empty answer.
  return said.trim() ? (JSON.parse(said)[0]?.fcsts ?? []) : [];
}

/** What an airport's own forecast warns of between two instants, about a day ahead at most. */
export async function hazardsAt(icao: string, from: number, to: number): Promise<string[]> {
  const words = new Map<string, boolean>();
  for (const period of await airportPeriods(icao)) {
    if (period.timeFrom * 1000 >= to || period.timeTo * 1000 <= from) continue;
    const isSure = !/PROB|TEMPO/.test(period.fcstChange ?? "");
    for (const word of hazardsIn(period)) words.set(word, isSure || words.get(word) === true);
  }
  return [...words].map(([word, isSure]) => (isSure ? word : `${word} possible`));
}

/** The weather at an airport around the time a flight is there. What can't be had is left out. */
export async function airportWeather(airport: TripAirport, at: number): Promise<AirportWeather> {
  const hour = 3_600_000;
  const [forecast, hazards, alerts] = await Promise.all([
    forecastFor(airport).catch(() => undefined),
    airport.icao ? hazardsAt(airport.icao, at - hour, at + hour).catch(() => []) : [],
    airport.country === "US" ? alertsFor(airport).catch(() => undefined) : undefined,
  ]);
  const local = `${clockIn(at, airport.timezone).slice(0, 13)}:00`;
  const i = forecast?.hourly.time.indexOf(local) ?? -1;
  return {
    temperature: forecast?.hourly.temperature_2m[i] ?? undefined,
    code: forecast?.hourly.weather_code[i] ?? undefined,
    hazards,
    // Today's alerts say nothing about a flight days from now.
    alerts: at < Date.now() + 24 * hour ? (alerts ?? []) : [],
  };
}
