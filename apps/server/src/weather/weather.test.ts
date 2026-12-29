import type { WeatherResult } from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setHomeFetch } from "../home/connection";
import { homeRoutes } from "../home/routes";
import { installFakeHomeAssistant } from "../testing/fake-home-assistant";
import { fakeWeb } from "../testing/fake-web";
import { createHarness, json } from "../testing/harness";
import { clearLive } from "../trips/live";
import { setWebOverride } from "../web/override";
import { alertsFor, hazardsAt } from "./forecast";
import { weatherTool } from "./tools";

const NOW = new Date("2026-12-23T15:10:00Z");
let asked: string[] = [];

/** The pretend services, with a test's own answer from some of them. */
const web = (own: Record<string, unknown> = {}, status = 200) =>
  setWebOverride({
    ...fakeWeb,
    fetch: async (url, options) => {
      asked.push(url);
      const host = Object.keys(own).find((name) => url.includes(name));
      if (!host) return fakeWeb.fetch(url, options);
      const page = await fakeWeb.fetch("https://en.wikipedia.org/x");
      return { ...page, status, body: Buffer.from(JSON.stringify(own[host])) };
    },
  });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  asked = [];
  clearLive();
  web();
  installFakeHomeAssistant();
});
afterEach(() => {
  vi.useRealTimers();
  setWebOverride({});
  setHomeFetch(null);
});

async function setup(home = true) {
  const h = await createHarness({ routes: [homeRoutes] });
  if (home) {
    await h.request("/api/home", { ...json({ url: "http://ha:8123", token: "x" }), method: "PUT" });
  }
  return (place?: string) => weatherTool.execute!({ place }, {} as never) as Promise<WeatherResult>;
}

describe("the weather tool", () => {
  it("answers in sentences for where Home Assistant says the owner is", async () => {
    const ask = await setup();
    const result = await ask();
    expect(result.place).toBe("home");
    expect(result.now).toBe(
      "Wednesday 3:00 PM: 50°F, feels like 45°F, cloudy, wind 12 mph, gusts to 28 mph",
    );
    expect(result.hours?.slice(0, 2)).toEqual([
      "From Wednesday 3:00 PM, for three hours: 50°F, cloudy, 10% chance of rain or snow",
      "From Wednesday 6:00 PM, for three hours: 50°F, rain, 80% chance of rain or snow",
    ]);
    expect(result.days?.[0]?.words).toBe(
      "Today, Wednesday, December 23: rain, high 54°F, low 39°F, 80% chance of rain or snow, sunrise 7:15 AM, sunset 4:23 PM",
    );
    expect(result.days?.[1]?.words).toMatch(/^Tomorrow, Thursday, December 24: partly cloudy/);
    expect(result.alerts).toEqual([
      {
        event: "Winter Storm Warning",
        until: "Wednesday 9:00 PM",
        advice: "Travel only if you must.",
      },
    ]);
    // Small models write these when nobody named a place.
    for (const place of ["home", "America/Chicago", "my location"]) {
      expect((await ask(place)).place).toBe("home");
    }
  });

  it("takes a town or an airport, and says where alerts aren't known", async () => {
    const ask = await setup();
    const lisbon = await ask("Lisbon");
    expect(lisbon.place).toBe("Lisbon, Portugal");
    expect(lisbon.alertsNote).toBe("Alerts are only known in the US.");
    const newark = await ask("EWR");
    expect(newark.place).toBe("Newark Liberty International Airport (EWR)");
    expect(newark.alertsNote).toBe("There are no weather alerts there now.");
    expect(newark.airport).toEqual(["Low clouds or fog", "Gusts to 37 mph", "Snow possible"]);
    web({ "geocoding-api": { results: [] } });
    expect((await ask("Nowhereville")).error).toMatch(/no place called "Nowhereville"/);
  });

  it("says what it doesn't know, and still gives the alerts", async () => {
    const ask = await setup();
    web({ "api.open-meteo.com": { error: true } }, 429);
    const busy = await ask();
    expect(busy.error).toMatch(/too many requests from this address today/);
    expect(busy.alerts).toHaveLength(1);
    expect(busy.days).toBeUndefined();
    clearLive();
    // Alerts that can't be had mustn't sound like there are none.
    web({ "api.weather.gov": {} }, 500);
    const unsure = await ask();
    expect(unsure.alertsNote).toBe("The alerts couldn't be checked.");
    expect(unsure.now).toBeTruthy();
    const lost = await setup(false);
    expect((await lost()).error).toMatch(/Connect Home Assistant/);
  });
});

// What the services really sent on December 23, 2026.
describe("real answers", () => {
  it("reads a tornado warning", async () => {
    const properties = {
      event: "Tornado Warning",
      onset: "2026-12-23T07:26:00-05:00",
      expires: "2026-12-23T08:00:00-05:00",
      ends: "2026-12-23T08:00:00-05:00",
      instruction:
        "Move to an interior room on the lowest floor of a well-built building\naway from windows.",
    };
    web({ "api.weather.gov": { features: [{ properties }] } });
    expect(await alertsFor({ latitude: 30.4, longitude: -85.7 })).toMatchObject([
      {
        event: "Tornado Warning",
        until: "Wednesday 8:00 AM",
        advice:
          "Move to an interior room on the lowest floor of a well-built building away from windows.",
      },
    ]);
  });

  it("finds what may hold flights up in Newark's forecast, and only at that time", async () => {
    const period = (timeFrom: number, timeTo: number, more: object) => ({
      timeFrom,
      timeTo,
      fcstChange: "FM",
      wgst: null,
      visib: "6+",
      vertVis: null,
      wxString: null,
      ...more,
    });
    const cloud = (base: number) => [{ cover: "BKN", base, type: null }];
    const fcsts = [
      period(1798041600, 1798070400, { wgst: 20, clouds: cloud(2500) }),
      period(1798070400, 1798088400, { wgst: 26, wxString: "-RA", clouds: cloud(1500) }),
      period(1798088400, 1798113600, { wgst: 32, visib: 3, wxString: "RA", clouds: cloud(900) }),
      period(1798113600, 1798135200, { wgst: 37, visib: 1, wxString: "RA BR", clouds: cloud(500) }),
    ];
    web({ "aviationweather.gov": [{ fcsts }] });
    const at = (iso: string) => {
      const ms = Date.parse(iso);
      return hazardsAt("KEWR", ms - 3_600_000, ms + 3_600_000);
    };
    expect(await at("2026-12-23T20:00:00Z")).toEqual([]);
    expect(await at("2026-12-24T09:00:00Z")).toEqual(["Low clouds or fog", "Gusts to 37 mph"]);
    expect(await at("2026-12-24T15:00:00Z")).toEqual(["Low clouds or fog", "Gusts to 43 mph"]);
    expect(await at("2026-12-26T15:00:00Z")).toEqual([]);
  });
});
