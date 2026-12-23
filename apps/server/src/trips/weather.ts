import type { TripRecord, TripWeather } from "@alfred/shared";
import type { Db } from "../db/client";
import { addDays, isoDate, parseIsoDate } from "../lib/zoned-time";
import { safeFetch } from "../web/http";
import { webOverride } from "../web/override";
import { updatePage } from "./store";

/** Open-Meteo is free, needs no key, and forecasts this far ahead. */
export const FORECAST_DAYS = 15;

async function getJson<T>(url: string): Promise<T> {
  const page = await (webOverride().fetch ?? safeFetch)(url, { timeoutMs: 20_000 });
  if (page.status >= 400) throw new Error(`The weather service answered ${page.status}.`);
  return JSON.parse(page.body.toString("utf8")) as T;
}

type Daily = {
  daily?: {
    time: string[];
    temperature_2m_max: (number | null)[];
    temperature_2m_min: (number | null)[];
    weather_code: (number | null)[];
    precipitation_probability_max?: (number | null)[];
  };
};

/** The forecast for a trip's days, or last year's weather on them when the trip is too far off. */
export async function weatherFor(
  trip: Pick<TripRecord, "destination" | "startsOn" | "endsOn">,
): Promise<TripWeather | undefined> {
  const [city = "", ...rest] = trip.destination.split(",").map((part) => part.trim());
  const { results = [] } = await getJson<{
    results?: {
      latitude: number;
      longitude: number;
      country?: string;
      country_code?: string;
      admin1?: string;
    }[];
  }>(
    `https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name: city, count: "5" })}`,
  );
  const region = rest.map((part) => part.toLowerCase());
  const place =
    results.find(({ country, country_code, admin1 }) =>
      [country, country_code, admin1].some((name) => name && region.includes(name.toLowerCase())),
    ) ?? results[0];
  if (!place) return undefined;

  const today = isoDate(parseIsoDate(new Date().toISOString().slice(0, 10))!);
  const horizon = isoDate(addDays(parseIsoDate(today)!, FORECAST_DAYS - 1));
  const usual = trip.startsOn > horizon;
  const lastYear = (day: string) => `${Number(day.slice(0, 4)) - 1}${day.slice(4)}`;
  // A long trip's later days have no forecast yet.
  const from = [trip.startsOn, today].sort()[1]!;
  const to = [trip.endsOn, horizon].sort()[0]!;
  if (!usual && to < from) return undefined;
  const params = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    timezone: "auto",
    start_date: usual ? lastYear(trip.startsOn) : from,
    end_date: usual ? lastYear(trip.endsOn) : to,
    daily: `temperature_2m_max,temperature_2m_min,weather_code${usual ? "" : ",precipitation_probability_max"}`,
  });
  const { daily } = await getJson<Daily>(
    usual
      ? `https://archive-api.open-meteo.com/v1/archive?${params}`
      : `https://api.open-meteo.com/v1/forecast?${params}`,
  );
  const days = (daily?.time ?? []).flatMap((time, i) => {
    const high = daily!.temperature_2m_max[i];
    const low = daily!.temperature_2m_min[i];
    if (high == null || low == null) return [];
    const rain = daily!.precipitation_probability_max?.[i];
    return [
      {
        day: usual ? `${Number(time.slice(0, 4)) + 1}${time.slice(4)}` : time,
        high: Math.round(high),
        low: Math.round(low),
        ...(rain == null ? {} : { rain }),
        code: daily!.weather_code[i] ?? 0,
      },
    ];
  });
  return days.length ? { usual, checkedAt: new Date().toISOString(), days } : undefined;
}

/** Brings a trip's weather up to date. Weather that can't be had leaves the page as it is. */
export async function refreshWeather(db: Db, trip: TripRecord): Promise<void> {
  try {
    const weather = await weatherFor(trip);
    if (weather) await updatePage(db, trip.id, (page) => ({ ...page, weather }));
  } catch (error) {
    console.error(`[alfred] no weather for ${trip.title}:`, (error as Error).message);
  }
}
