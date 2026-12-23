import type { TripRecord, TripResult, TripsListResult } from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeRequestContext } from "../agent/context";
import { saveAccount } from "../google/accounts";
import { clearAccessTokens } from "../google/client";
import { setGoogleFetch } from "../google/http";
import { setModelOverride } from "../models/registry";
import { setPushSend } from "../push/push";
import { pushRoutes } from "../push/routes";
import { createFakeGoogleWorld } from "../testing/fake-google-world";
import { defaultFakeScript } from "../testing/fake-script";
import { fakeWeb } from "../testing/fake-web";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, lastUserText, scriptedModel } from "../testing/mock-model";
import "../tools";
import { setWebOverride } from "../web/override";
import { buildState } from "./build";
import { checkTrips, lookAfterTrips } from "./check";
import { tripRoutes } from "./routes";
import { fileBookings, getTrip, listTrips, saveTrip } from "./store";
import { tripsListTool, tripsRemoveTool, tripsSaveTool, tripsSectionTool } from "./tools";
import { weatherFor } from "./weather";

const HOME = "alex@fernhill.example";
let pushed: { title: string; body: string; url: string }[] = [];

const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const run = <T>(
  // biome-ignore lint/suspicious/noExplicitAny: tools are called directly, as Mastra would
  tool: { execute?: any },
  input: unknown,
) =>
  tool.execute(input, {
    requestContext: makeRequestContext({
      threadId: "t",
      modelId: "fake",
      think: false,
      toolsets: ["trips"],
      timezone: "UTC",
      now: new Date(),
    }),
  }) as Promise<T>;

beforeEach(() => {
  pushed = [];
  clearAccessTokens();
  setGoogleFetch(createFakeGoogleWorld({ timeZone: "UTC" }).google.fetcher);
  setWebOverride(fakeWeb);
  setPushSend((async (_sub: unknown, payload: string) => {
    pushed.push(JSON.parse(payload));
    return { statusCode: 201, body: "", headers: {} };
  }) as never);
  setModelOverride(scriptedModel(defaultFakeScript), [FAKE_MODEL_INFO]);
});

afterEach(() => {
  setGoogleFetch(null);
  setWebOverride({});
  setPushSend(null);
  setModelOverride(null);
});

async function setup() {
  const h = await createHarness({
    env: { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" },
    routes: [tripRoutes, pushRoutes],
  });
  const { db } = h.services;
  const { dataDir } = h.services.config;
  await h.request(
    "/api/push/subscriptions",
    json({ endpoint: "https://push.example.com/1", keys: { p256dh: "k", auth: "a" } }),
  );
  const turnOn = async () => {
    const res = await h.request("/api/trips/settings", {
      ...json({ enabled: true, timezone: "UTC" }),
      method: "PUT",
    });
    await checkTrips(db);
    return res;
  };
  return { h, db, dataDir, turnOn };
}

const flight = {
  kind: "flight" as const,
  title: "AA 41",
  from: "London",
  to: "Lisbon",
  start: "2030-06-02T09:40",
};
const stay = {
  kind: "stay" as const,
  title: "Casa Azul",
  city: "Lisbon",
  start: "2030-06-02",
  end: "2030-06-09",
};

describe("trips from booking emails", () => {
  it("makes one trip of the flights and the hotel, and leaves out what the email doesn't say", async () => {
    const { db, turnOn } = await setup();
    expect((await turnOn()).status).toBe(400);
    await saveAccount(db, { email: HOME, scopes: [], refreshToken: `refresh-${HOME}` });
    expect((await turnOn()).status).toBe(200);
    const trips = await listTrips(db);
    expect(trips).toHaveLength(1);
    expect(trips[0]).toMatchObject({ title: "Lisbon", startsOn: day(20), endsOn: day(25) });
    expect(trips[0]?.bookings.map((b) => [b.title, b.start.slice(10), b.end?.slice(10)])).toEqual([
      ["AA 41", "T09:40", "T12:25"],
      ["Casa Azul", "T15:00", "T11:00"],
      // The arrival time wasn't in the email, so there's none.
      ["AA 48", "T18:10", undefined],
    ]);
    // Each is looked for in the calendar.
    expect(trips[0]?.bookings.map((b) => b.calendar)).toEqual([
      expect.stringContaining("e-flight"),
      expect.stringContaining("e-hotel"),
      false,
    ]);
    expect(trips[0]?.questions.map((q) => q.text)).toEqual([
      expect.stringMatching(
        /^For AA 41, the email says .* at 9:40 AM, but your calendar says .* at 10:15 AM\. Which is right\?$/,
      ),
      expect.stringMatching(/Fado night, tickets booked.*no booking email.*part of Lisbon\?$/),
    ]);
    expect(pushed).toEqual([
      expect.objectContaining({ title: "Please check your trip", url: `/trips/${trips[0]?.id}` }),
    ]);
  });
});

describe("where a booking belongs", () => {
  it("joins separate flights once the hotel shows that they're one trip", async () => {
    const { db, dataDir } = await setup();
    await fileBookings(db, dataDir, [flight]);
    await fileBookings(db, dataDir, [
      { ...flight, title: "BB 7", from: "Porto", to: "London", start: "2030-06-09T18:00" },
    ]);
    expect(await listTrips(db)).toHaveLength(2);
    await fileBookings(db, dataDir, [stay]);
    const [trip, ...others] = await listTrips(db);
    expect(others).toEqual([]);
    expect(trip).toMatchObject({ title: "Lisbon", startsOn: "2030-06-02", endsOn: "2030-06-09" });
    expect(trip?.bookings).toHaveLength(3);
  });

  it("takes the flight home from where the trip is, a new time, and a cancellation", async () => {
    const { db, dataDir } = await setup();
    await fileBookings(db, dataDir, [{ ...flight, confirmation: "ABC123" }]);
    const home = { ...flight, from: "Lisbon", to: "London", start: "2030-06-12T18:00" };
    await fileBookings(db, dataDir, [home]);
    await fileBookings(db, dataDir, [
      { ...flight, confirmation: "ABC123", start: "2030-06-02T11:15" },
    ]);
    const [trip] = await listTrips(db);
    expect(trip?.endsOn).toBe("2030-06-12");
    expect(trip?.bookings.map((b) => b.start)).toEqual(["2030-06-02T11:15", "2030-06-12T18:00"]);
    await fileBookings(db, dataDir, [{ ...flight, confirmation: "ABC123", cancelled: true }]);
    expect((await listTrips(db))[0]?.bookings.map((b) => b.to)).toEqual(["London"]);
  });

  it("is named after where it goes, not where the planes are changed", async () => {
    const { db, dataDir } = await setup();
    const leg = (from: string, to: string, start: string, end: string) => ({
      ...flight,
      title: `${from} ${to}`,
      from,
      to,
      start: `2030-06-${start}`,
      end: `2030-06-${end}`,
    });
    const there = [
      leg("Chicago, IL, US (ORD)", "Newark, NJ, US (EWR)", "02T17:15", "02T20:32"),
      leg("Newark, NJ, US (EWR)", "Lisbon, PT (LIS)", "02T21:55", "03T10:05"),
    ];
    await fileBookings(db, dataDir, there);
    const name = async () => (await listTrips(db)).map((t) => [t.title, t.destination]);
    expect(await name()).toEqual([["Lisbon", "Lisbon, PT"]]);
    await fileBookings(db, dataDir, [
      leg("Lisbon, PT (LIS)", "Newark (EWR)", "10T11:50", "10T15:45"),
      leg("Newark (EWR)", "Chicago (ORD)", "10T17:59", "10T19:44"),
    ]);
    expect(await name()).toEqual([["Lisbon", "Lisbon, PT"]]);
    // A name the owner gave stays.
    const [trip] = await listTrips(db);
    await saveTrip(db, { ...trip!, title: "Our anniversary", fromEmail: false });
    await fileBookings(db, dataDir, [{ ...stay, city: "Sintra", start: "2030-06-04" }]);
    expect((await name())[0]?.[0]).toBe("Our anniversary");
  });

  it("makes no trip of a dinner at home, but keeps one during a trip", async () => {
    const { db, dataDir } = await setup();
    const dinner = { kind: "food" as const, title: "Ramiro", start: "2030-06-04T20:00" };
    await fileBookings(db, dataDir, [dinner]);
    expect(await listTrips(db)).toEqual([]);
    await fileBookings(db, dataDir, [stay]);
    await fileBookings(db, dataDir, [dinner]);
    expect((await listTrips(db))[0]?.bookings).toHaveLength(2);
  });

  it("never swallows a trip the owner made", async () => {
    const { db, dataDir } = await setup();
    const dates = { startsOn: "2030-06-05", endsOn: "2030-06-07" };
    await saveTrip(db, { title: "Kids at camp", destination: "Leeds", ...dates });
    await fileBookings(db, dataDir, [stay]);
    const [trip] = await listTrips(db);
    expect(trip).toMatchObject({ title: "Kids at camp", startsOn: "2030-06-02" });
  });
});

describe("a trip's page", () => {
  const built = async (id: string) => {
    for (let i = 0; i < 100 && buildState(id).building; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return buildState(id);
  };

  it("is built with a photo, weather, places, a plan and a list, and keeps what's ticked", async () => {
    const { h, db } = await setup();
    const { trip } = await run<TripResult>(tripsSaveTool, {
      destination: "Lisbon, Portugal",
      startsOn: day(40),
      endsOn: day(44),
    });
    const id = trip!.id;
    const start = await (
      await h.request(`/api/trips/${id}/build`, json({ wishes: "Good coffee" }))
    ).json();
    expect(start.building).toBeTruthy();
    expect(await built(id)).toEqual({ building: undefined, buildError: undefined });

    const { page } = (await getTrip(db, id))!;
    expect(page.intro).toMatch(/^Five easy days/);
    expect(page.wishes).toBe("Good coffee");
    expect(page.photo?.credit).toBe("https://en.wikipedia.org/wiki/Lisbon");
    // Too far off for a forecast, so it's last year's, on this year's days.
    expect(page.weather).toMatchObject({ usual: true });
    expect(page.weather?.days.map((d) => d.day)).toEqual([40, 41, 42, 43, 44].map(day));
    expect(page.sections.map((s) => s.title)).toEqual([
      "See and do",
      "Eat and drink",
      "Good to know",
      "Packing list",
      "Ideas for each day",
    ]);
    const [castle, tram] = page.sections[0]!.items!;
    expect(castle?.url).toMatch(/^https:\/\/bread-notes\.example/);
    // It named a note that wasn't there, so there's no link.
    expect(tram?.url).toBeUndefined();
    // A day that isn't in the trip is dropped.
    expect(page.sections[4]?.items?.map((i) => i.day)).toEqual([day(40)]);

    const packing = page.sections[3]!;
    const items = `/api/trips/${id}/sections/${packing.id}/items`;
    await h.request(items, json({ item: packing.items![0]!.id, done: true }));
    await h.request(items, json({ title: "Teddy" }));
    await run(tripsSectionTool, {
      trip: "lisbon",
      title: "Phrases",
      kind: "facts",
      items: [{ title: "Olá", text: "Hello", url: "javascript:alert(1)" }],
    });
    await h.request(`/api/trips/${id}/build`, json({}));
    await built(id);
    const again = (await getTrip(db, id))!.page;
    expect(again.wishes).toBe("Good coffee");
    expect(again.sections[3]?.items?.map((i) => [i.title, i.done])).toEqual([
      ["Walking shoes", true],
      ["Plug adapter", undefined],
      ["Teddy", undefined],
    ]);
    // What was asked for in chat stays, and only web links are kept.
    expect(again.sections[5]).toMatchObject({ title: "Phrases", items: [{ title: "Olá" }] });
    expect(again.sections[5]?.items?.[0]?.url).toBeUndefined();
  });

  it("keeps what it can of an answer that isn't quite right", async () => {
    const { h, db } = await setup();
    setModelOverride(
      scriptedModel(() => ({
        text: '{"items": [{"title": "Tram 28", "text": "Slow."}]}\n{"title": "Alfama"}, {"title": "Cut o',
      })),
      [FAKE_MODEL_INFO],
    );
    const dates = { startsOn: day(3), endsOn: day(5) };
    const { id } = await saveTrip(db, { title: "Lisbon", destination: "Lisbon", ...dates });
    await h.request(`/api/trips/${id}/build`, json({}));
    await built(id);
    const [places] = (await getTrip(db, id))!.page.sections;
    expect(places?.items?.map((item) => item.title)).toEqual(["Tram 28", "Alfama"]);
  });

  it("says what couldn't be written, and still builds the rest", async () => {
    const { h, db } = await setup();
    setWebOverride({
      search: async () => {
        throw new Error("no search");
      },
      fetch: async () => {
        throw new Error("no network");
      },
    });
    setModelOverride(
      scriptedModel((prompt, options) =>
        lastUserText(prompt).includes('part to write is "Eat and drink"')
          ? { text: "I'd rather not." }
          : defaultFakeScript(prompt, options),
      ),
      [FAKE_MODEL_INFO],
    );
    const dates = { startsOn: day(3), endsOn: day(5) };
    const { id } = await saveTrip(db, { title: "Rome", destination: "Rome", ...dates });
    await h.request(`/api/trips/${id}/build`, json({}));
    expect((await built(id)).buildError).toMatch(/couldn't write Eat and drink/);
    const { page } = (await getTrip(db, id))!;
    expect(page.sections).toHaveLength(4);
    expect(page.photo).toBeUndefined();
    expect(page.weather).toBeUndefined();
  });
});

describe("looking after trips", () => {
  it("tells of a flight a day before, once", async () => {
    const { db, dataDir } = await setup();
    const start = new Date(Date.now() + 20 * 3_600_000).toISOString().slice(0, 16);
    await fileBookings(db, dataDir, [
      { ...flight, start },
      { ...flight, title: "AA 48", start: `${day(3)}T10:00` },
    ]);
    await lookAfterTrips(db);
    await lookAfterTrips(db);
    expect(pushed).toEqual([
      expect.objectContaining({
        title: "Lisbon: AA 41 soon",
        body: expect.stringContaining(
          `${start.slice(11)} on ${start.slice(0, 10)}, London to Lisbon`,
        ),
      }),
    ]);
  });

  it("asks for a forecast when the trip is near, and only for days that have one", async () => {
    const asked: string[] = [];
    setWebOverride({
      ...fakeWeb,
      fetch: async (url, options) => {
        asked.push(url);
        return fakeWeb.fetch(url, options);
      },
    });
    const weather = await weatherFor({
      destination: "Lisbon",
      startsOn: day(10),
      endsOn: day(30),
    });
    expect(weather?.usual).toBe(false);
    expect(weather?.days.at(-1)?.day).toBe(day(14));
    expect(new URL(asked[1]!).hostname).toBe("api.open-meteo.com");
  });

  it("lists what's coming up, and asks before removing a whole trip", async () => {
    const { h, db } = await setup();
    const add = (body: object) => h.request("/api/trips", json(body));
    expect((await add({ destination: "Oslo", startsOn: day(9), endsOn: day(3) })).status).toBe(400);
    await add({ destination: "Oslo, Norway", startsOn: day(3), endsOn: day(9) });
    await add({ destination: "Bath", startsOn: day(-9), endsOn: day(-3) });
    const { trips } = await run<TripsListResult>(tripsListTool, {});
    expect(trips.map((t) => t.title)).toEqual(["Oslo"]);
    const asks = tripsRemoveTool.requireApproval as unknown as (input: object) => boolean;
    expect(asks({ trip: "Oslo" })).toBe(true);
    expect(asks({ trip: "Oslo", section: "Phrases" })).toBe(false);
    expect(await run<TripResult>(tripsRemoveTool, { trip: "Paris" })).toEqual({
      error: expect.stringMatching(/no trip like "Paris".*Oslo/),
    });
    await run(tripsRemoveTool, { trip: "Oslo" });
    expect((await listTrips(db)).map((t: TripRecord) => t.title)).toEqual(["Bath"]);
  });
});
