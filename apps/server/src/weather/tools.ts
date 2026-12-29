import { TOOL, type WeatherResult } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { registerToolset } from "../agent/toolsets";
import { ownerPlace } from "../home/owner";
import { services } from "../services";
import { airportOf } from "../trips/airports";
import { LiveError } from "../trips/live";
import { placeOf } from "../trips/weather";
import {
  alertsFor,
  type Forecast,
  forecastFor,
  hazardsAt,
  type Point,
  sayTime,
  skyWord,
} from "./forecast";

const HOUR_MS = 3_600_000;
const DAYS_SHOWN = 10;

const fahrenheit = (celsius: number) => `${Math.round((celsius * 9) / 5 + 32)}°F`;
const mph = (kmh: number) => Math.round(kmh * 0.621);
const rainWords = (chance: number | null | undefined) =>
  chance == null ? "" : `, ${chance}% chance of rain or snow`;

/** The forecast in sentences, so the model has no times or units to work out. */
function inWords({ current, hourly, daily }: Forecast): Partial<WeatherResult> {
  const first = hourly.time.findIndex((time) => time >= current.time.slice(0, 13));
  const hours: string[] = [];
  for (let i = first; i < first + 36 && i + 2 < hourly.time.length; i += 3) {
    const temperature = hourly.temperature_2m[i];
    if (temperature == null) continue;
    const worst = Math.max(...hourly.weather_code.slice(i, i + 3).map((code) => code ?? 0));
    const chance = Math.max(...hourly.precipitation_probability.slice(i, i + 3).map((p) => p ?? 0));
    hours.push(
      `From ${sayTime(hourly.time[i]!)}, for three hours: ${fahrenheit(temperature)}, ${skyWord(worst)}${rainWords(chance)}`,
    );
  }
  const today = current.time.slice(0, 10);
  const days = daily.time.slice(0, DAYS_SHOWN).flatMap((date, i) => {
    const high = daily.temperature_2m_max[i];
    const low = daily.temperature_2m_min[i];
    if (high == null || low == null || date < today) return [];
    const name = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
      timeZone: "UTC",
      weekday: "long",
      month: "long",
      day: "numeric",
    });
    const prefix = i === 0 ? "Today, " : i === 1 ? "Tomorrow, " : "";
    const code = daily.weather_code[i] ?? 0;
    const gusts = mph(daily.wind_gusts_10m_max[i] ?? 0);
    const sun =
      i < 2 ? `, sunrise ${clock(daily.sunrise[i])}, sunset ${clock(daily.sunset[i])}` : "";
    const words = `${prefix}${name}: ${skyWord(code)}, high ${fahrenheit(high)}, low ${fahrenheit(low)}${rainWords(daily.precipitation_probability_max[i])}${gusts >= 25 ? `, gusts to ${gusts} mph` : ""}${sun}`;
    return [{ date, code, high, low, words }];
  });
  const gusts = mph(current.wind_gusts_10m);
  const wind = mph(current.wind_speed_10m);
  return {
    now: `${sayTime(current.time)}: ${fahrenheit(current.temperature_2m)}, feels like ${fahrenheit(current.apparent_temperature)}, ${skyWord(current.weather_code)}, wind ${wind} mph${gusts > wind + 5 ? `, gusts to ${gusts} mph` : ""}`,
    hours,
    days,
  };
}

const clock = (local = "") => sayTime(local).replace(/^\w+ /, "");

type Target = Point & { name: string; icao?: string };

/** The place that was asked about, or where the owner is. */
async function targetOf(place: string): Promise<Target | { problem: string }> {
  // Small models write "home", or the time zone from their instructions, such as America/Chicago.
  const isHere = /^(here|home|my (home|place|location|area)|current location|near me|\w+\/\w+)$/i;
  if (!place || isHere.test(place)) {
    return ownerPlace(services().db);
  }
  const airport = airportOf(
    /^[A-Za-z]{3}$/.test(place) ? place : /\(([A-Z]{3})\)/.exec(place)?.[1],
  );
  if (airport) return { ...airport, name: `${airport.name} (${airport.code})` };
  const found = await placeOf(place);
  if (!found) return { problem: `There's no place called "${place}". Ask which town they mean.` };
  // Say which one it is, as many towns share a name.
  const name = [found.name ?? place, found.admin1, found.country].filter(Boolean).join(", ");
  return { ...found, name };
}

export const weatherTool = createTool({
  id: TOOL.weather,
  description:
    "The weather where the owner is, or in a town or at an airport: now, hour by hour, the next 10 days, and US weather alerts.",
  inputSchema: z.object({
    place: z
      .string()
      .max(100)
      .optional()
      .describe(
        "Only when they name a town or an airport. Otherwise leave it out: it's where they are",
      ),
  }),
  execute: async ({ place }): Promise<WeatherResult> => {
    const target = await targetOf(place?.trim() ?? "").catch(() => ({
      problem: "The weather service can't be reached just now.",
    }));
    if ("problem" in target) return { error: target.problem };

    const result: WeatherResult = { place: target.name };
    const [forecast, alerts] = await Promise.allSettled([forecastFor(target), alertsFor(target)]);
    if (alerts.status === "rejected") result.alertsNote = "The alerts couldn't be checked.";
    else if (!alerts.value) result.alertsNote = "Alerts are only known in the US.";
    else if (alerts.value.length) result.alerts = alerts.value.map(({ from, to, ...said }) => said);
    else result.alertsNote = "There are no weather alerts there now.";
    if (target.icao) {
      const hazards = await hazardsAt(target.icao, Date.now(), Date.now() + 24 * HOUR_MS).catch(
        () => [],
      );
      if (hazards.length) result.airport = hazards;
    }
    if (forecast.status === "fulfilled") return { ...result, ...inWords(forecast.value) };
    const isBusy = forecast.reason instanceof LiveError && forecast.reason.status === 429;
    const why = isBusy
      ? "Open-Meteo has had too many requests from this address today."
      : "Open-Meteo can't be reached just now.";
    return { ...result, error: `There's no forecast. ${why}` };
  },
});

registerToolset({
  id: "weather",
  summary:
    "the weather outside, here or anywhere: rain, snow, temperature, wind, what to wear, sunrise and sunset, storms and severe weather alerts",
  describe: () =>
    "weather_get: with no place it's for where the owner is, so don't ask. Answer what they asked in a sentence or two, with the times as given, and name the place. Always say it first when there's an alert. Never guess the weather.",
  tools: () => ({ [TOOL.weather]: weatherTool }),
});
