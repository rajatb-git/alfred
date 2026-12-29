import type { Brief, Watching } from "@alfred/shared";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { homeRoutes } from "../home/routes";
import { addFact } from "../memory/store";
import { setModelOverride } from "../models/registry";
import { addReminder } from "../reminders/store";
import { installFakeHomeAssistant } from "../testing/fake-home-assistant";
import { fakeWeb } from "../testing/fake-web";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { createThread, upsertMessage } from "../threads/store";
import { clearLive } from "../trips/live";
import { tripRoutes } from "../trips/routes";
import { addBooking, saveTrip } from "../trips/store";
import { setWebOverride } from "../web/override";
import { briefRoutes } from "./routes";

// Tuesday, 9 AM in Chicago.
const NOW = new Date("2026-12-22T15:00:00Z");

/** The pretend services, with some answers of a test's own. Null is one that's down. */
const serve = (own: Record<string, unknown> = {}) => {
  clearLive();
  setWebOverride({
    ...fakeWeb,
    fetch: async (url, options) => {
      const host = Object.keys(own).find((name) => url.includes(name));
      if (host && own[host] === null) throw new Error("It's down");
      const page = await fakeWeb.fetch(host ? "https://en.wikipedia.org/x" : url, options);
      return host ? { ...page, body: Buffer.from(JSON.stringify(own[host])) } : page;
    },
  });
};
/** A warning in Chicago and Newark, from and until these hours of December 22. */
const warning = (event: string, onset: string, ends: string) => ({
  features: [
    {
      properties: {
        event,
        onset: `2026-12-22T${onset}:00-06:00`,
        ends: `2026-12-22T${ends}:00-06:00`,
      },
    },
  ],
});
const NO_HAZARDS = {
  "aviationweather.gov": [],
  "nasstatus.faa.gov": "<A></A>",
  "api.weather.gov": { features: [] },
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  serve();
  installFakeHomeAssistant();
});
afterEach(() => {
  vi.useRealTimers();
  setWebOverride({});
});

/** A flight at this time, and what the card says of it and of the weather. */
async function setup(start: string, end: string, { hasKey = true, isHome = false } = {}) {
  setModelOverride(null, []);
  const h = await createHarness({ routes: [briefRoutes, tripRoutes, homeRoutes] });
  if (hasKey) await h.request("/api/flight-status", json({ key: "good-key" }, "PUT"));
  if (isHome) {
    await h.request("/api/home", json({ url: "http://ha.local:8123", token: "good" }, "PUT"));
  }
  const day = start.slice(0, 10);
  const trip = await saveTrip(h.services.db, {
    title: "Newark",
    destination: "Newark",
    startsOn: day,
    endsOn: day,
  });
  await addBooking(h.services.db, trip.id, {
    kind: "flight",
    title: "AA 41",
    from: "Chicago (ORD)",
    to: "Newark (EWR)",
    start,
    end,
  });
  const look = async () => {
    const query = new URLSearchParams({ timezone: "America/Chicago" });
    const answer = (await (await h.request(`/api/watching?${query}`)).json()) as Watching;
    // The rest of the day has its own test.
    return answer.watched.filter(({ topic }) => /Flight|Weather warning/.test(topic));
  };
  return { h, look, trip };
}

it("says what could hold up today's flight, the worst first", async () => {
  serve({ "api.weather.gov": warning("Winter Storm Warning", "06:00", "18:00") });
  const { look, trip } = await setup("2026-12-22T17:00", "2026-12-22T20:10");
  const [flight, ...others] = await look();
  expect(others).toEqual([]);
  expect(flight).toMatchObject({
    topic: "Flight",
    level: "bad",
    title: "AA 41 to Newark",
    when: "Today at 5:40 PM",
    says: "It may well not leave as planned. Ask the airline what changing it would cost.",
    url: `/trips/${trip.id}/today?day=2026-12-22`,
  });
  expect(flight!.reasons).toEqual([
    expect.stringMatching(/^Winter Storm Warning in Chicago until /),
    "40 minutes late so far",
    "Low clouds or fog, gusts to 37 mph, and snow possible in Chicago when you leave",
    "ORD now: departures are 16 minutes to 30 minutes late (snow)",
    "Low clouds or fog, gusts to 37 mph, and snow possible in Newark when you land",
  ]);
});

it("leaves out what's too far off or has landed, and says when the airline can't be asked", async () => {
  const far = await setup("2026-12-26T17:00", "2026-12-26T20:10");
  expect(await far.look()).toEqual([]);
  const past = await setup("2026-12-22T05:00", "2026-12-22T08:10", { hasKey: false });
  expect(await past.look()).toEqual([]);
  const { look } = await setup("2026-12-23T17:00", "2026-12-23T20:10", { hasKey: false });
  const [flight] = await look();
  expect(flight).toMatchObject({ when: "Tomorrow at 5:00 PM", level: "watch" });
  // What an airport is like today says nothing about tomorrow.
  expect(flight!.reasons.join("\n")).not.toContain("Departures");
  expect(flight!.note).toMatch(/FlightAware key/);
});

it("only counts weather that's there when the plane is", async () => {
  serve({
    ...NO_HAZARDS,
    "api.weather.gov": warning("Severe Thunderstorm Warning", "08:00", "09:45"),
  });
  const { look } = await setup("2026-12-22T17:00", "2026-12-22T20:10", { hasKey: false });
  // Without its status it's never called calm.
  expect((await look())[0]).toMatchObject({ level: "watch", reasons: [] });
  expect((await look())[0]!.says).toBe(
    "Alfred can't see whether it's on time. There's no bad weather at ORD or EWR.",
  );

  // The afternoon before, a warning for the evening of the flight counts already.
  vi.setSystemTime(new Date("2026-12-21T20:00:00Z"));
  serve({ ...NO_HAZARDS, "api.weather.gov": warning("High Wind Warning", "12:00", "23:00") });
  expect((await look())[0]).toMatchObject({ when: "Tomorrow at 5:00 PM", level: "bad" });
});

it("remembers a delay when FlightAware stops answering, and never calls it calm then", async () => {
  serve(NO_HAZARDS);
  const { look } = await setup("2026-12-22T17:00", "2026-12-22T20:10");
  expect((await look())[0]).toMatchObject({ when: "Today at 5:40 PM", level: "watch" });
  vi.setSystemTime(new Date("2026-12-22T15:20:00Z"));
  serve({ ...NO_HAZARDS, "aeroapi.flightaware.com": null });
  expect((await look())[0]).toMatchObject({
    when: "Today at 5:40 PM",
    level: "watch",
    reasons: ["40 minutes late so far"],
    note: "FlightAware doesn't answer. The delay is as it was at 9:00 AM.",
  });
  serve({ ...NO_HAZARDS, "api.open-meteo.com": null, "api.weather.gov": null });
  const { look: other } = await setup("2026-12-22T18:00", "2026-12-22T21:10", { hasKey: false });
  expect((await other())[0]).toMatchObject({
    level: "watch",
    says: "Its status and the weather can't be looked at now. Check with the airline.",
  });
});

it("follows a flight until its bags are found, and a connection that can't be made", async () => {
  const flights = (over: object) => ({
    flights: [
      {
        scheduled_out: "2026-12-22T14:00:00Z",
        estimated_out: "2026-12-22T14:00:00Z",
        scheduled_in: "2026-12-22T17:00:00Z",
        estimated_in: "2026-12-22T17:00:00Z",
        origin: { code_iata: "ORD" },
        destination: { code_iata: "EWR" },
        ...over,
      },
    ],
  });
  const now = (over: object) =>
    serve({
      ...NO_HAZARDS,
      "aeroapi.flightaware.com": flights(over),
    });
  const { look, h, trip } = await setup("2026-12-22T08:00", "2026-12-22T12:00");
  const left = { actual_out: "2026-12-22T14:00:00Z", actual_off: "2026-12-22T14:10:00Z" };
  now(left);
  expect((await look())[0]!.says).toBe("It has left, and lands at 12:00 PM Newark time.");
  now({ ...left, diverted: true });
  expect((await look())[0]!.says).toMatch(/^It's going to another airport/);
  now({ cancelled: true });
  expect((await look())[0]).toMatchObject({
    level: "bad",
    ask: expect.stringMatching(/is cancelled/),
  });

  // It lands after the next one has left.
  await addBooking(h.services.db, trip.id, {
    kind: "flight",
    title: "Flight to Lisbon",
    from: "Newark (EWR)",
    to: "Lisbon (LIS)",
    start: "2026-12-22T13:00",
  });
  now({ ...left, estimated_in: "2026-12-22T18:30:00Z" });
  expect((await look())[0]).toMatchObject({
    title: "Flight to Lisbon",
    level: "bad",
    says: "You'd land in EWR after it has left. Ask the airline for a later one.",
  });

  now({ ...left, actual_in: "2026-12-22T17:00:00Z", baggage_claim: "4" });
  vi.setSystemTime(new Date("2026-12-22T17:30:00Z"));
  const landed = (await look()).find(({ title }) => title === "AA 41 to Newark");
  expect(landed).toMatchObject({
    level: "good",
    says: "Landed at 12:00 PM Newark time. Bags on belt 4.",
  });
});

it("keeps tomorrow morning's flight, whatever the model picks, and what waits for a yes", async () => {
  const { h, look } = await setup("2026-12-23T06:10", "2026-12-23T09:10");
  setModelOverride(
    scriptedModel(() => ({ text: "1: 3\n2: 3" })),
    [FAKE_MODEL_INFO],
  );
  vi.setSystemTime(new Date("2026-12-23T02:00:00Z"));
  for (const text of ["Call Mom", "Water the plants"]) {
    const starts = "2026-12-22T21:00";
    await addReminder(h.services.db, { text, starts, timezone: "America/Chicago" });
  }
  await createThread(h.services.db, { id: "thr_mail", title: "Write to Rosa" });
  const parts = [{ type: "tool-gmail_send", state: "approval-requested", input: {} }];
  await upsertMessage(h.services.db, "thr_mail", {
    id: "m1",
    parent_id: null,
    format: "ai-sdk/v6",
    content: { role: "assistant", parts },
  });
  expect((await look())[0]).toMatchObject({ topic: "Flight", when: "Tomorrow at 6:40 AM" });
  const { watched } = await h
    .request("/api/watching?timezone=America/Chicago")
    .then((answer) => answer.json() as Promise<Watching>);
  expect(watched[1]).toMatchObject({
    title: "Should I send it?",
    says: expect.stringContaining("“Write to Rosa”"),
    url: "/chat/thr_mail",
  });
});

it("says when to leave, on the card and on Today, by the flight as it is now", async () => {
  serve(NO_HAZARDS);
  const { look, h } = await setup("2026-12-22T17:00", "2026-12-22T20:10", { isHome: true });
  await h.request("/api/travel-time", json({ key: "good-key" }, "PUT"));
  // 40 minutes late: at the airport by 3:40, 48 minutes away.
  expect((await look())[0]!.says).toMatch(/^Leave by 2:52 PM\. It could be late/);
  const brief = (await (await h.request("/api/brief?timezone=America/Chicago")).json()) as Brief;
  const [travel] = brief.sections.find(({ title }) => title === "Travel")!.lines;
  expect(travel?.text).toMatch(/^AA 41 to Newark, today at 5:40 PM\. Leave by 2:52 PM\./);
  vi.setSystemTime(new Date("2026-12-22T21:05:00Z"));
  expect((await look())[0]!.says).toMatch(/^It's time to go: 2:52 PM was the time to leave\./);
});

it("says what it couldn't look at", async () => {
  serve({ "api.weather.gov": null });
  const h = await createHarness({ routes: [briefRoutes, homeRoutes] });
  setModelOverride(null, []);
  await h.request("/api/home", json({ url: "http://ha.local:8123", token: "good" }, "PUT"));
  const answer = await (await h.request("/api/watching?timezone=America/Chicago")).json();
  expect(answer).toMatchObject({ problems: ["Weather warnings"] });
});

it("warns of the weather at home, with what the weather service advises", async () => {
  const { look } = await setup("2026-12-26T17:00", "2026-12-26T20:10", { isHome: true });
  expect(await look()).toMatchObject([
    {
      topic: "Weather warning",
      level: "bad",
      title: "Winter Storm Warning",
      when: expect.stringMatching(/^until Tuesday/),
      says: "Travel only if you must.",
    },
  ]);
});

it("shows only what matters, as the model sees it, and never fills the card up", async () => {
  let asked = "";
  let says = "1: 1\n2: 3\n3: 1";
  setModelOverride(
    scriptedModel((prompt) => {
      asked = JSON.stringify(prompt);
      return { text: says };
    }),
    [FAKE_MODEL_INFO],
  );
  const { services, request } = await createHarness({ routes: [briefRoutes] });
  const { db } = services;
  await addFact(db, "The owner's daughter is called Mia");
  const add = (text: string, time: string) =>
    addReminder(db, { text, starts: `2026-12-22T${time}`, timezone: "America/Chicago" });
  await add("Water the plants", "16:00");
  await add("Mia's school play", "16:20");
  await add("Take the bins out", "20:00");
  const look = async () =>
    (await (await request("/api/watching?timezone=America/Chicago")).json()) as Watching;
  const chosen = async () => {
    await look();
    await vi.waitFor(async () => expect((await look()).isChoosing).toBe(false));
    return (await look()).watched.map(({ title, when }) => `${title} ${when}`);
  };

  // With no mail, calendar or home connected, he can't say that nothing needs them.
  expect((await look()).isBlind).toBe(true);
  // Nothing is urgent, so until the model has looked there's nothing to show.
  expect(await look()).toMatchObject({ isChoosing: true, watched: [], more: 3 });
  expect(await chosen()).toEqual(["Mia's school play 4:20 PM"]);
  expect(asked).toContain("daughter is called Mia");
  expect((await look()).more).toBe(2);

  // An answer without marks changes nothing.
  says = "The play, of course";
  vi.setSystemTime(new Date("2026-12-22T21:35:00Z"));
  expect(await chosen()).toEqual(["Mia's school play 4:20 PM, in 45 minutes"]);
  // What's over goes away, and nothing takes its place.
  says = "1: 1";
  vi.setSystemTime(new Date("2026-12-22T23:00:00Z"));
  expect(await chosen()).toEqual([]);
  expect((await look()).more).toBe(1);
});

it("shows what's about to start when no model can look", async () => {
  setModelOverride(null, []);
  const { services, request } = await createHarness({ routes: [briefRoutes] });
  for (const [text, time] of [
    ["Dentist", "09:40"],
    ["Take the bins out", "20:00"],
  ]) {
    const starts = `2026-12-22T${time}`;
    await addReminder(services.db, { text: text!, starts, timezone: "America/Chicago" });
  }
  const answer = await request("/api/watching?timezone=America/Chicago");
  const { watched, more } = (await answer.json()) as Watching;
  expect(watched).toMatchObject([{ title: "Dentist", when: "9:40 AM, in 40 minutes" }]);
  expect(more).toBe(1);
});
