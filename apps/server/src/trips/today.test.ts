import type { TripRecord, TripToday } from "@alfred/shared";
import JSZip from "jszip";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeRequestContext } from "../agent/context";
import { saveAccount } from "../google/accounts";
import { clearAccessTokens } from "../google/client";
import { setGoogleFetch } from "../google/http";
import { setHomeFetch } from "../home/connection";
import { OWNER } from "../home/owner";
import { homeRoutes } from "../home/routes";
import { setModelOverride } from "../models/registry";
import { setPushSend } from "../push/push";
import { pushRoutes } from "../push/routes";
import { createFakeGoogle } from "../testing/fake-google";
import { installFakeHomeAssistant } from "../testing/fake-home-assistant";
import { fakeWeb } from "../testing/fake-web";
import { makePdf, makePng } from "../testing/fixtures";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { setWebOverride } from "../web/override";
import { airportIn, milesBetween, zoneIn } from "./airports";
import { checkTrips } from "./check";
import { tellOfChanges } from "./flight-alerts";
import { flightNumber } from "./flights";
import { clearLive } from "./live";
import { tripRoutes } from "./routes";
import { addBooking, listTrips, type NewBooking, saveTrip } from "./store";
import { faaDelays } from "./today";
import { tripsTodayTool } from "./tools";

// Tuesday, 9 AM in Chicago.
const NOW = new Date("2026-12-22T15:00:00Z");
let asked: string[] = [];
let posted: string[] = [];

/** The pretend services, with some answers of a test's own. */
const web = (own: Record<string, unknown> = {}) =>
  setWebOverride({
    ...fakeWeb,
    fetch: async (url, options) => {
      asked.push(url);
      if (options?.body) posted.push(options.body);
      const host = Object.keys(own).find((name) => url.includes(name));
      const page = await fakeWeb.fetch(host ? "https://en.wikipedia.org/x" : url, options);
      return host ? { ...page, body: Buffer.from(JSON.stringify(own[host])) } : page;
    },
  });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  asked = [];
  posted = [];
  clearLive();
  web();
  installFakeHomeAssistant();
});
afterEach(() => {
  vi.useRealTimers();
  setWebOverride({});
  setHomeFetch(null);
  setPushSend(null);
  setGoogleFetch(null);
  setModelOverride(null);
});

const flight: NewBooking = {
  kind: "flight",
  title: "UA 1892",
  from: "Chicago, IL (ORD)",
  to: "Newark, NJ (EWR)",
  start: "2026-12-22T17:00",
  end: "2026-12-22T20:10",
  confirmation: "HK4P2L",
};

async function setup(
  bookings: NewBooking[],
  options: { key?: boolean; home?: boolean; maps?: boolean } = {},
) {
  const h = await createHarness({
    env: { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" },
    routes: [tripRoutes, homeRoutes, pushRoutes],
  });
  const { db } = h.services;
  if (options.home ?? true) {
    await h.request("/api/home", { ...json({ url: "http://ha:8123", token: "x" }), method: "PUT" });
  }
  if (options.maps ?? true) {
    await h.request("/api/travel-time", { ...json({ key: "good" }), method: "PUT" });
  }
  if (options.key ?? true) {
    await h.request("/api/flight-status", { ...json({ key: "good" }), method: "PUT" });
  }
  const dates = { startsOn: "2026-12-22", endsOn: "2026-12-29" };
  const { id } = await saveTrip(db, { title: "Lisbon", destination: "Lisbon", ...dates });
  const ids: string[] = [];
  for (const booking of bookings) ids.push(await addBooking(db, id, booking));
  const today = async (query = ""): Promise<TripToday> =>
    (await h.request(`/api/trips/${id}/today?zone=America/Chicago${query}`)).json();
  return { h, db, id, ids, today };
}

describe("getting to the airport", () => {
  it("says when to leave, from the late departure and today's traffic", async () => {
    const { today, ids } = await setup([flight]);
    const now = await today();
    // Scheduled 5 PM in Chicago, 40 minutes late: be there two hours before, 48 minutes away.
    expect(now.next).toEqual({ bookingId: ids[0], at: "2026-12-22T23:40:00.000Z" });
    expect(now.leadMinutes).toBe(120);
    expect(now.beThereBy).toBe("2026-12-22T21:40:00.000Z");
    expect(now.leaveBy).toBe("2026-12-22T20:52:00.000Z");
    expect(now.drive).toMatchObject({
      from: "home",
      minutes: 48,
      clearMinutes: 34,
      road: "I-90 W",
    });
    expect(now.drive?.navigateUrl).toContain("destination=41.9786%2C-87.9048");
    expect(now.airport).toMatchObject({
      airport: { code: "ORD" },
      delays: ["Departures are 16 minutes to 30 minutes late (snow)"],
      security: { minutes: 22, precheckMinutes: 6, measured: false },
    });
  });

  it("never lets a hotel's check-in hide the flight to it", async () => {
    const hotel: NewBooking = {
      kind: "stay",
      title: "The Garden Hotel",
      place: "12 Oak St",
      city: "Newark",
      start: "2026-12-22T15:00",
      end: "2026-12-24",
    };
    const { today, ids } = await setup([hotel, flight]);
    const now = await today();
    expect(now.next?.bookingId).toBe(ids[1]);
    expect(now.leaveBy).toBe("2026-12-22T20:52:00.000Z");
  });

  it("starts from where they'll be on a day after they've flown, and never guesses that", async () => {
    const hotel: NewBooking = {
      kind: "stay",
      title: "The Garden Hotel",
      place: "12 Oak St",
      city: "Newark",
      start: "2026-12-23T15:00",
      end: "2026-12-25",
    };
    const meeting = (start: string): NewBooking => ({
      kind: "activity",
      title: "Client meeting",
      place: "200 Park Ave, Newark",
      start,
    });
    const { today, db, id } = await setup([
      { ...flight, start: "2026-12-22T17:00" },
      hotel,
      meeting("2026-12-24T09:00"),
    ]);
    // A room that's ready at 3 PM is no reason to leave at 2.
    const arriving = await today("&day=2026-12-23");
    expect(arriving.next?.at).toBe("2026-12-23T21:00:00.000Z");
    expect(arriving.leaveBy).toBeUndefined();
    expect(arriving.beThereBy).toBeUndefined();
    expect(arriving.drive).toMatchObject({ note: expect.stringMatching(/^You'll have traveled/) });
    // The next morning they wake up in the hotel.
    posted = [];
    const morning = await today("&day=2026-12-24");
    expect(morning.drive).toMatchObject({ from: "The Garden Hotel", minutes: 48 });
    expect(morning.leaveBy).toBe("2026-12-24T14:12:00.000Z");
    expect(posted.join()).toContain('"origin":{"address":"12 Oak St, Newark"}');
    // With nowhere to stay there's no telling.
    await addBooking(db, id, meeting("2026-12-27T09:00"));
    const later = await today("&day=2026-12-27");
    expect(later).toMatchObject({ beThereBy: "2026-12-27T15:00:00.000Z" });
    expect(later.leaveBy).toBeUndefined();
    // Once they're there, the phone knows best.
    vi.setSystemTime(new Date("2026-12-24T11:00:00Z"));
    clearLive();
    expect((await today("&day=2026-12-24")).drive?.from).toBe("home");
  });

  it("tells the model the times on each airport's own clock", async () => {
    await setup([flight]);
    const requestContext = makeRequestContext({
      threadId: "t1",
      modelId: "m",
      think: false,
      toolsets: ["trips"],
      timezone: "America/Chicago",
      now: NOW,
    });
    const { today } = (await tripsTodayTool.execute!({ day: "today" }, {
      requestContext,
    } as never)) as { today: string[] };
    expect(today).toEqual([
      "Leave by Tuesday 2:52 PM.",
      "Be there for UA 1892 by Tuesday 3:40 PM, 120 minutes before it leaves.",
      "The drive from home to Chicago O'Hare International Airport takes 48 minutes now (34 with no traffic), 21 miles by I-90 W.",
      "UA 1892 is 40 minutes late.",
      "It leaves Chicago at Tuesday 5:40 PM, not Tuesday 5:00 PM.",
      "Its gate is C18, terminal 1.",
      // 200 minutes on from 5 PM in Chicago, on Newark's clock.
      "It lands in Newark at Tuesday 9:20 PM.",
      "Weather in Chicago when it leaves: 50°F, cloudy, low clouds or fog, gusts to 37 mph, snow possible, Winter Storm Warning until Tuesday 9:00 PM.",
      "Weather in Newark when it lands: 50°F, rain, low clouds or fog, gusts to 37 mph, snow possible.",
      "Security lines at ORD: 22 minutes, 6 minutes with PreCheck (an estimate for this hour).",
      "Other flights at ORD: Departures are 16 minutes to 30 minutes late (snow).",
    ]);
  });

  it("allows three hours abroad, or what the owner asks for", async () => {
    const abroad = { ...flight, title: "UA 64", from: "Newark (EWR)", to: "Lisbon (LIS)" };
    const { h, id, ids, today } = await setup([abroad], { key: false });
    expect((await today()).leadMinutes).toBe(180);
    await h.request(`/api/trips/${id}/bookings/${ids[0]}`, {
      ...json({ leadMinutes: 90 }),
      method: "PATCH",
    });
    const now = await today();
    expect(now.leadMinutes).toBe(90);
    // 5 PM is on Newark's clock, whatever zone the phone is in.
    expect(now.next?.at).toBe("2026-12-22T22:00:00.000Z");
    // They're in Chicago, so there's no drive to Newark to time.
    expect(now.drive?.note).toMatch(/^Newark Liberty .* is 7\d\d miles from home/);
    expect(now.leaveBy).toBeUndefined();
  });

  it("starts from where Home Assistant says the owner is, and from nobody else's place", async () => {
    const { today } = await setup([flight]);
    const attributes = { latitude: 41.9, longitude: -87.7 };
    const sam = {
      entity_id: "person.sam",
      state: "home",
      attributes: { ...attributes, friendly_name: "Sam" },
    };
    const owner = {
      entity_id: "person.owner",
      state: "Work",
      attributes: { ...attributes, friendly_name: OWNER },
    };
    let people: object[] = [sam, owner];
    setHomeFetch(async () => Response.json(people));
    expect((await today()).drive).toMatchObject({ from: "Work", minutes: 48 });
    expect(JSON.parse(posted.at(-1)!)).toEqual({
      travelMode: "DRIVE",
      origin: { location: { latLng: { latitude: 41.9, longitude: -87.7 } } },
      destination: { location: { latLng: { latitude: 41.9786, longitude: -87.9048 } } },
      routingPreference: "TRAFFIC_AWARE",
    });

    people = [sam];
    const lost = await today();
    expect(lost.drive?.note).toMatch(/has nobody called/);
    expect(lost.leaveBy).toBeUndefined();
    people = [sam, { ...owner, attributes: { friendly_name: OWNER } }];
    expect((await today()).drive?.note).toMatch(/doesn't know where you are/);
  });

  it("asks Google at most every three minutes, and passes on what it says is wrong", async () => {
    const { h, today } = await setup([flight], { maps: false });
    expect((await today()).drive?.note).toBe("Add a Google Maps key to see the traffic.");
    const save = async (key: string) =>
      h.request("/api/travel-time", { ...json({ key }), method: "PUT" });
    expect((await (await save("wrong-key")).json()).error).toMatch(/turned the key down/);
    expect((await save("good")).status).toBe(200);
    posted = [];
    await today();
    await today();
    expect(posted).toHaveLength(1);
    vi.setSystemTime(new Date(NOW.getTime() + 4 * 60_000));
    await today();
    expect(posted).toHaveLength(2);

    clearLive();
    const message = "Routes API has not been used in project 1 before or it is disabled.";
    setWebOverride({
      fetch: async (url, options) => ({
        ...(await fakeWeb.fetch(url, options)),
        ...(url.includes("routes.googleapis.com")
          ? { status: 403, body: Buffer.from(JSON.stringify({ error: { message } })) }
          : {}),
      }),
    });
    expect((await today()).drive?.note).toBe(`Google Maps said: ${message}`);
  });

  it("counts the time between two flights instead of a drive", async () => {
    const second: NewBooking = {
      kind: "flight",
      title: "UA 64",
      from: "Newark (EWR)",
      to: "Lisbon (LIS)",
      start: "2026-12-22T21:55",
      end: "2026-12-23T10:05",
    };
    const { today, ids } = await setup([flight, second], { key: false });
    vi.setSystemTime(new Date("2026-12-22T23:30:00Z"));
    const now = await today();
    expect(now.next?.bookingId).toBe(ids[1]);
    // Lands 8:10 PM, leaves 9:55 PM, both on Newark's clock.
    expect(now.connection).toBe(105);
    expect(now.drive).toBeUndefined();
    // Once they've landed, what's left of it counts down.
    vi.setSystemTime(new Date("2026-12-23T01:30:00Z"));
    clearLive();
    expect(await today()).toMatchObject({ connection: 85, isThere: true });
    // The night flight is still there on the day it lands.
    const after = await today("&day=2026-12-23");
    expect(after.flights.map((f) => f.number)).toEqual(["UA 64"]);
  });

  it("says so when the first flight lands after the next one has left", async () => {
    const second: NewBooking = {
      kind: "flight",
      title: "UA 64",
      from: "Newark (EWR)",
      to: "Lisbon (LIS)",
      start: "2026-12-22T20:00",
    };
    const { today } = await setup([flight, second], { key: false });
    const missed = "You'd land in EWR after UA 64 has left. Ask the airline for a later one.";
    // Before the first one leaves, and in the air.
    expect((await today()).warnings).toEqual([missed]);
    vi.setSystemTime(new Date("2026-12-23T00:30:00Z"));
    clearLive();
    const now = await today();
    expect(now.warnings).toContain(missed);
    expect(now.connection).toBeLessThanOrEqual(0);
    expect(now.drive).toBeUndefined();
  });

  it("takes the way to a dinner, and says what's missing for the traffic", async () => {
    const dinner: NewBooking = {
      kind: "food",
      title: "Ramiro",
      place: "Av. Almirante Reis 1",
      city: "Lisbon",
      start: "2026-12-22T19:00",
    };
    const { today, ids } = await setup([dinner], { home: false });
    const now = await today();
    expect(now.next?.bookingId).toBe(ids[0]);
    expect(now.drive?.note).toMatch(/Connect Home Assistant/);
    expect(now.drive?.navigateUrl).toContain("Av.+Almirante+Reis+1%2C+Lisbon");
  });
});

describe("telling of changes", () => {
  it("notifies when the time or gate changes, once each, and stops when it's left", async () => {
    const { h, db } = await setup([flight]);
    const pushed: { title: string; body: string; url: string }[] = [];
    setPushSend(async (_, payload) => {
      pushed.push(JSON.parse(String(payload)));
      return { statusCode: 201, body: "", headers: {} };
    });
    await h.request(
      "/api/push/subscriptions",
      json({ endpoint: "https://push.example.com/1", keys: { p256dh: "k", auth: "a" } }),
    );
    const look = async (status: object) => {
      const origin = { code_iata: "ORD" };
      const mine = {
        scheduled_out: "2026-12-22T23:00:00Z",
        origin,
        terminal_origin: "1",
        ...status,
      };
      web({ "aeroapi.flightaware.com": { flights: [mine] } });
      clearLive();
      pushed.length = 0;
      await tellOfChanges(db, 24);
      return pushed.map(({ title, body }) => `${title}. ${body}`);
    };
    // On time, and a gate that isn't news at the first look.
    expect(await look({ gate_origin: "C18" })).toEqual([]);
    expect(await look({ gate_origin: "C18" })).toEqual([]);
    expect(await look({ gate_origin: "B4" })).toEqual([
      "UA 1892 leaves from gate B4, terminal 1. It was gate C18, terminal 1. It leaves at 5:00 PM.",
    ]);
    // Six minutes isn't worth a notification, but two lots of six are.
    expect(await look({ gate_origin: "B4", estimated_out: "2026-12-22T23:06:00Z" })).toEqual([]);
    expect(await look({ gate_origin: "B4", estimated_out: "2026-12-22T23:12:00Z" })).toEqual([
      "UA 1892 leaves at 5:12 PM. It was 5:00 PM. It leaves from gate B4, terminal 1.",
    ]);
    expect(await look({ gate_origin: "B9", estimated_out: "2026-12-23T00:30:00Z" })).toEqual([
      "UA 1892 leaves at 6:30 PM. It was 5:12 PM. It leaves from gate B9, terminal 1. It was gate B4, terminal 1.",
    ]);
    // FlightAware loses the gate for a moment, then it's back.
    expect(await look({ estimated_out: "2026-12-23T00:30:00Z" })).toEqual([]);
    expect(await look({ gate_origin: "B9", estimated_out: "2026-12-23T00:30:00Z" })).toEqual([]);
    expect(await look({ gate_origin: "B9", actual_out: "2026-12-23T00:55:00Z" })).toEqual([]);
    asked = [];
    expect(await look({ gate_origin: "A1", estimated_out: "2026-12-23T05:00:00Z" })).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("tells of a cancelled flight, and leaves far-off ones alone", async () => {
    const later = { ...flight, title: "UA 5", start: "2026-12-24T17:00", confirmation: undefined };
    const { h, db } = await setup([flight, later]);
    const pushed: string[] = [];
    setPushSend(async (_, payload) => {
      pushed.push(JSON.parse(String(payload)).title);
      return { statusCode: 201, body: "", headers: {} };
    });
    await h.request(
      "/api/push/subscriptions",
      json({ endpoint: "https://push.example.com/1", keys: { p256dh: "k", auth: "a" } }),
    );
    const origin = { code_iata: "ORD" };
    const cancelled = { scheduled_out: "2026-12-22T23:00:00Z", origin, cancelled: true };
    web({ "aeroapi.flightaware.com": { flights: [cancelled] } });
    // Eight hours before, only the look that reaches a day ahead includes it.
    await tellOfChanges(db, 4);
    expect(asked.filter((url) => url.includes("/flights/"))).toEqual([]);
    await tellOfChanges(db, 24);
    await tellOfChanges(db, 24);
    expect(pushed).toEqual(["UA 1892 is cancelled"]);
    expect(asked.filter((url) => url.includes("/flights/UAL5?"))).toEqual([]);
  });
});

describe("what the FAA says", () => {
  // Texts it really sent on December 23, 2026.
  it("doesn't call an airport closed when it's closed to small planes only", async () => {
    const closed = (code: string, reason: string) =>
      `<Airport><ARPT>${code}</ARPT><Reason>${reason}</Reason></Airport>`;
    const notices = [
      closed("LAX", "!LAX 05/277 LAX AD AP CLSD TO NON SKED TRANSIENT GA ACFT EXC 24HR PPR"),
      closed("SNA", "!SNA 12/050 SNA AD AP CLSD DLY 0700-1415 2612220700-2612241415"),
      closed("BUF", "!BUF 12/101 BUF AD AP CLSD 2612231200-2612240500"),
      "<Ground_Delay><ARPT>LAS</ARPT><Reason>other</Reason><Avg>1 hour</Avg></Ground_Delay>",
    ];
    setWebOverride({
      fetch: async (url) => ({
        ...(await fakeWeb.fetch(url)),
        body: Buffer.from(notices.join("")),
      }),
    });
    expect(await faaDelays("LAX")).toEqual([]);
    expect(await faaDelays("SNA")).toEqual(["The airport closes for part of each day"]);
    expect(await faaDelays("BUF")).toEqual([
      "The FAA says the airport is closed. Check with your airline",
    ]);
    expect(await faaDelays("LAS")).toEqual(["Flights to here are held, by 1 hour on average"]);
  });
});

describe("the flight itself", () => {
  it("doesn't show a plane that's flying another leg under the same number", async () => {
    const { today } = await setup([flight], { key: false });
    vi.setSystemTime(new Date("2026-12-23T00:30:00Z"));
    expect((await today()).flights[0]?.plane?.inbound).toBe(false);
    const plane = { lat: 39.8, lon: -104.7, alt_baro: 30000, gs: 400 };
    web({ "api.adsb.lol": { ac: [plane], now: Date.now() } });
    clearLive();
    expect((await today()).flights[0]?.plane).toBeUndefined();
  });

  it("picks the leg that leaves from the right airport, and asks at most every five minutes", async () => {
    const { today } = await setup([flight]);
    const [mine] = (await today()).flights;
    expect(mine).toMatchObject({
      number: "UA 1892",
      origin: { code: "ORD" },
      status: { state: "delayed", terminal: "1", gate: "C18" },
      manageUrl: "https://www.united.com/en/us/mytrips",
    });
    await today();
    const looks = () => asked.filter((url) => url.includes("/flights/")).length;
    expect(looks()).toBe(1);
    vi.setSystemTime(new Date(NOW.getTime() + 6 * 60_000));
    await today();
    expect(looks()).toBe(2);
  });

  /** What FlightAware says of a flight, in minutes from its time. */
  const legAt = (out: string, more: object = {}, late = 0, from = "ORD", to = "EWR") => {
    const at = (minutes: number) => new Date(Date.parse(out) + minutes * 60_000).toISOString();
    return {
      scheduled_out: at(0),
      estimated_out: at(late),
      scheduled_in: at(130),
      estimated_in: at(130 + late),
      origin: { code_iata: from },
      destination: { code_iata: to },
      ...more,
    };
  };
  const statusOf = (...flights: object[]) => web({ "aeroapi.flightaware.com": { flights } });

  it("takes tonight's flight and not yesterday's, also when only the city is known", async () => {
    statusOf(
      legAt("2026-12-22T03:30:00Z", { actual_in: "2026-12-22T05:40:00Z" }),
      legAt("2026-12-23T03:30:00Z", { gate_origin: "B4" }),
    );
    const { today } = await setup([
      { ...flight, from: "Chicago", start: "2026-12-22T21:30", end: undefined },
    ]);
    const now = await today();
    expect(now.flights[0]?.status).toMatchObject({ state: "on-time", gate: "B4" });
    expect(now.next?.at).toBe("2026-12-23T03:30:00.000Z");
  });

  it("goes along to the next day when the flight is that late", async () => {
    // From 5 PM to 7 AM.
    statusOf(legAt("2026-12-22T23:00:00Z", {}, 14 * 60));
    const { today, ids } = await setup([flight]);
    vi.setSystemTime(new Date("2026-12-23T10:00:00Z"));
    clearLive();
    const now = await today("&day=2026-12-23");
    expect(now.next).toEqual({ bookingId: ids[0], at: "2026-12-23T13:00:00.000Z" });
    expect(now.leaveBy).toBe("2026-12-23T10:12:00.000Z");
  });

  it("keeps a delay when FlightAware stops answering, and says so", async () => {
    statusOf(legAt("2026-12-22T23:00:00Z", {}, 120));
    const { today } = await setup([{ ...flight, from: "Chicago" }]);
    expect((await today()).next?.at).toBe("2026-12-23T01:00:00.000Z");
    vi.setSystemTime(new Date("2026-12-22T15:20:00Z"));
    clearLive();
    web({ "aeroapi.flightaware.com": "not an answer" });
    const later = await today();
    expect(later.next?.at).toBe("2026-12-23T01:00:00.000Z");
    expect(later.flights[0]).toMatchObject({ isOld: true, origin: { code: "ORD" } });
    // Within those hours it was to leave, and nobody saw whether it did.
    vi.setSystemTime(new Date("2026-12-22T19:30:00Z"));
    clearLive();
    statusOf(legAt("2026-12-22T23:00:00Z", {}, 120));
    await today();
    vi.setSystemTime(new Date("2026-12-23T01:10:00Z"));
    clearLive();
    web({ "aeroapi.flightaware.com": "not an answer" });
    expect((await today()).warnings).toEqual([
      "UA 1892 was to leave at 7:00 PM. Alfred can't see whether it has.",
    ]);
  });

  it("tells of a cancelled one, and has no road to the airport once they're there", async () => {
    statusOf(legAt("2026-12-22T23:00:00Z", { gate_origin: "C18" }));
    const { today } = await setup([flight]);
    const attributes = { friendly_name: OWNER, latitude: 41.975, longitude: -87.9 };
    const owner = { entity_id: "person.owner", state: "not_home", attributes };
    setHomeFetch(async () => Response.json([owner]));
    const there = await today();
    expect(there).toMatchObject({ isThere: true, warnings: [] });
    expect(there.leaveBy).toBeUndefined();
    // Living beside the airport isn't being at it.
    setHomeFetch(async () => Response.json([{ ...owner, state: "home" }]));
    expect((await today()).leaveBy).toBeDefined();
    statusOf(legAt("2026-12-22T23:00:00Z", { cancelled: true }));
    clearLive();
    expect((await today()).warnings).toEqual([
      "UA 1892 is cancelled. Ask the airline for another flight or your money back.",
    ]);
  });

  it("shows the hotel once they've landed, however late", async () => {
    const hotel: NewBooking = {
      kind: "stay",
      title: "The Garden Hotel",
      place: "12 Oak St, Newark",
      start: "2026-12-22T15:00",
      end: "2026-12-24",
    };
    const { today, ids } = await setup([flight, hotel]);
    statusOf(legAt("2026-12-22T23:00:00Z", { actual_in: "2026-12-23T01:10:00Z" }));
    vi.setSystemTime(new Date("2026-12-23T01:30:00Z"));
    const now = await today();
    expect(now.next?.bookingId).toBe(ids[1]);
    expect(now.drive?.minutes).toBe(48);
  });

  it("shows the plane on its way, first to here and then to there", async () => {
    const { today } = await setup([flight]);
    expect((await today()).flights[0]?.plane).toBeUndefined();
    vi.setSystemTime(new Date("2026-12-22T21:00:00Z"));
    const [before] = (await today()).flights;
    // It's over Indiana, still bringing others to Chicago.
    expect(before?.plane).toMatchObject({ inbound: true, altitudeFeet: 31000, speedMph: 506 });
    expect(before?.plane?.milesToGo).toBeGreaterThan(80);
    expect(before?.plane?.percent).toBeUndefined();

    const left = { actual_out: "2026-12-22T23:42:00Z", actual_off: "2026-12-22T23:58:00Z" };
    const origin = { code_iata: "ORD" };
    const flying = {
      scheduled_out: "2026-12-22T23:00:00Z",
      registration: "N38451",
      origin,
      ...left,
    };
    web({ "aeroapi.flightaware.com": { flights: [flying] } });
    clearLive();
    vi.setSystemTime(new Date("2026-12-23T00:30:00Z"));
    const [after] = (await today()).flights;
    expect(after?.status?.state).toBe("flying");
    expect(after?.plane).toMatchObject({ inbound: false, percent: expect.any(Number) });
    expect(asked.some((url) => url.includes("/v2/reg/N38451"))).toBe(true);
  });

  it("says why there's no status, and never makes one up", async () => {
    const { today, h } = await setup([
      flight,
      { kind: "flight", title: "Flight home", start: "2026-12-22T21:00" },
      { kind: "flight", title: "UA 5", from: "Denver (DEN)", start: "2026-12-28T10:00" },
    ]);
    web({ "aeroapi.flightaware.com": { flights: [] } });
    const [first, home] = (await today()).flights;
    expect(first?.status).toBeUndefined();
    expect(first?.statusNote).toMatch(/has no UA 1892 from ORD that day/);
    expect(home?.statusNote).toMatch(/no flight number/);
    const [later] = (await today("&day=2026-12-28")).flights;
    expect(later?.statusNote).toMatch(/starts two days before/);

    const bad = await h.request("/api/flight-status", {
      ...json({ key: "wrong-key" }),
      method: "PUT",
    });
    expect(bad.status).toBe(200);
    web();
    const refused = await h.request("/api/flight-status", {
      ...json({ key: "wrong-key" }),
      method: "PUT",
    });
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toMatch(/turned the key down/);
    const stored = await h.services.db.execute(
      "SELECT value FROM settings WHERE key = 'trips.flight-status'",
    );
    expect(String(stored.rows[0]?.value)).toContain('"key":"v1.');
  });

  it("knows airports by their code, and a city only when it has one", () => {
    expect(airportIn("Chicago, IL, US (ORD)")?.timezone).toBe("America/Chicago");
    expect(airportIn("Lisbon")?.code).toBe("LIS");
    expect(airportIn("London")).toBeUndefined();
    // DFW is Dallas's too, and nobody asks a Newark flyer about JFK.
    for (const city of ["Dallas", "Washington, DC", "Cincinnati", "Tokyo"]) {
      expect(airportIn(city), city).toBeUndefined();
    }
    expect(airportIn("Newark")?.code).toBe("EWR");
    expect(airportIn("San Francisco")?.code).toBe("SFO");
    expect(zoneIn("Chicago")).toBe("America/Chicago");
    expect(airportIn("Nowhere (XXQ)")).toBeUndefined();
    expect(flightNumber("Flight TP202 to Lisbon")).toEqual({ airline: "TP", number: "202" });
    expect(flightNumber("Flight home")).toBeUndefined();
    expect(Math.round(milesBetween(airportIn("ORD")!, airportIn("EWR")!))).toBeCloseTo(718, -1);
  });
});

describe("passes and receipts", () => {
  const png = { name: "pass.png", type: "image/png" };
  const post = (data: Buffer, file: { name: string; type: string }, kind = "pass") => {
    const body = new FormData();
    body.append("file", new File([new Uint8Array(data)], file.name, { type: file.type }));
    body.append("kind", kind);
    return { method: "POST", body };
  };
  const uploads = async (db: Awaited<ReturnType<typeof setup>>["db"]) =>
    Number((await db.execute("SELECT COUNT(*) AS n FROM uploads")).rows[0]?.n);

  it("turns a picture, a PDF and a wallet pass into pictures, and deletes them with the booking", async () => {
    const { h, db, id, ids } = await setup([flight]);
    const url = `/api/trips/${id}/bookings/${ids[0]}/documents`;
    const add = async (...args: Parameters<typeof post>) => h.request(url, post(...args));
    expect((await add(await makePng(600, 900), png)).status).toBe(201);
    await add(
      makePdf(["Page one", "Page two"]),
      { name: "bags.pdf", type: "application/pdf" },
      "bag",
    );
    const zip = new JSZip();
    const message = "M1MORGAN/ALEX         EHK4P2L ORDEWRUA 1892 356Y021A0034 100";
    const barcodes = [{ format: "PKBarcodeFormatAztec", message, messageEncoding: "iso-8859-1" }];
    const auxiliaryFields = [{ key: "seat", label: "SEAT", value: "21A" }];
    zip.file("pass.json", JSON.stringify({ barcodes, boardingPass: { auxiliaryFields } }));
    const wallet = await zip.generateAsync({ type: "nodebuffer" });
    const trip = (await (
      await add(wallet, { name: "ua.pkpass", type: "application/vnd.apple.pkpass" })
    ).json()) as TripRecord;
    const documents = trip.bookings[0]!.documents!;
    expect(documents.map((d) => [d.title, d.images.length, d.details])).toEqual([
      ["Boarding pass", 1, undefined],
      ["Bag receipt", 2, undefined],
      ["Boarding pass", 1, "Seat 21A"],
    ]);
    expect(await uploads(db)).toBe(5);

    const bad = await add(Buffer.from("not a picture"), { name: "x.bin", type: "" });
    expect((await bad.json()).error).toMatch(/Use a picture, a PDF or a wallet pass/);
    const [first] = documents;
    const less = await h.request(`${url}/${first!.id}`, { method: "DELETE" });
    expect(((await less.json()) as TripRecord).bookings[0]?.documents).toHaveLength(2);
    expect(await uploads(db)).toBe(4);
    await h.request(`/api/trips/${id}/bookings/${ids[0]}`, { method: "DELETE" });
    expect(await uploads(db)).toBe(0);
  });

  it("draws a wallet pass's barcode large, with white around it", async () => {
    const { h, db, id, ids } = await setup([flight]);
    const zip = new JSZip();
    const barcode = { format: "PKBarcodeFormatPDF417", message: "M1TEST", messageEncoding: "" };
    zip.file("pass.json", JSON.stringify({ barcode, boardingPass: {} }));
    const data = await zip.generateAsync({ type: "nodebuffer" });
    await h.request(
      `/api/trips/${id}/bookings/${ids[0]}/documents`,
      post(data, { name: "a.pkpass", type: "" }),
    );
    const [image] = (await listTrips(db))[0]!.bookings[0]!.documents![0]!.images;
    const { readUploadBytes } = await import("../uploads/store");
    const picture = sharp(await readUploadBytes(h.services.config.dataDir, image!));
    const { width } = await picture.metadata();
    expect(width).toBeGreaterThan(400);
    const { data: pixels } = await picture.raw().toBuffer({ resolveWithObject: true });
    expect([...pixels.subarray(0, 3)]).toEqual([255, 255, 255]);
  });

  it("keeps what comes by email with its flight, once", async () => {
    const { db } = await setup([{ ...flight, start: "2026-12-24T17:00", end: undefined }]);
    const google = createFakeGoogle();
    const b64 = (data: Buffer | string) => Buffer.from(data).toString("base64url");
    const mail = (id: string, subject: string, text: string, attachment?: object) => ({
      id,
      threadId: id,
      internalDate: String(NOW.getTime()),
      payload: {
        headers: [{ name: "Subject", value: subject }],
        parts: [
          { mimeType: "text/plain", body: { data: b64(text) } },
          ...(attachment ? [attachment] : []),
        ],
      },
    });
    const pdf = makePdf(["BOARDING PASS UA 1892"]);
    const messages = [
      mail("m1", "Your boarding pass", "UA1892 on December 24", {
        mimeType: "application/pdf",
        filename: "pass.pdf",
        body: { attachmentId: "a1", size: pdf.length },
      }),
      mail("m2", "Your baggage receipt", "Confirmation HK4P2L. One checked bag, $40."),
      mail("m3", "Your boarding pass", "DL 77 for somebody else"),
    ];
    google.on("GET", /\/messages$/, () => ({ messages: messages.map(({ id }) => ({ id })) }));
    google.on("GET", /\/messages\/m\d$/, ({ url }) =>
      messages.find(({ id }) => url.pathname.endsWith(id)),
    );
    google.on("GET", /\/attachments\/a1$/, () => ({ data: b64(pdf) }));
    google.on("GET", /calendarList$/, () => ({ items: [] }));
    setGoogleFetch(google.fetcher);
    clearAccessTokens();
    setModelOverride(
      scriptedModel(() => ({ text: '{"bookings": []}' })),
      [FAKE_MODEL_INFO],
    );
    await saveAccount(db, {
      email: "a@b.example",
      scopes: [],
      refreshToken: "refresh-a@b.example",
    });
    await db.execute(
      `INSERT INTO settings (key, value) VALUES ('trips', '{"enabled":true,"timezone":"UTC"}')`,
    );
    await checkTrips(db);
    await checkTrips(db);
    const [booking] = (await listTrips(db))[0]!.bookings;
    expect(booking?.documents?.map((d) => [d.kind, d.images.length, d.threadId])).toEqual([
      ["pass", 1, "m1"],
      // Nothing to show but the email itself.
      ["bag", 0, "m2"],
    ]);
  });
});
