import type { Watching } from "@alfred/shared";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { homeRoutes } from "../home/routes";
import { addFact } from "../memory/store";
import { setModelOverride } from "../models/registry";
import { addReminder } from "../reminders/store";
import { installFakeHomeAssistant } from "../testing/fake-home-assistant";
import { fakeWeb } from "../testing/fake-web";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { clearLive } from "../trips/live";
import { tripRoutes } from "../trips/routes";
import { addBooking, saveTrip } from "../trips/store";
import { setWebOverride } from "../web/override";
import { briefRoutes } from "./routes";

// Tuesday, 9 AM in Chicago.
const NOW = new Date("2026-12-22T15:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  clearLive();
  setWebOverride(fakeWeb);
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
  return { look, trip };
}

it("says what could hold up today's flight, the worst first", async () => {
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
    "ORD: Departures are 16 minutes to 30 minutes late (snow)",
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
  expect(flight!.reasons.at(-1)).toMatch(/FlightAware key/);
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

it("shows the one or two things of the day that matter most, as the model sees them", async () => {
  let asked = "";
  let says = "2";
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
  const titles = async () => (await look()).watched.map(({ title }) => title);

  // Until the model has chosen, it's in the order of the day.
  const before = await look();
  expect(before).toMatchObject({ isChoosing: true, more: 1 });
  expect(before.watched[0]).toMatchObject({
    topic: "To do",
    title: "Water the plants",
    when: "4:00 PM",
  });
  await vi.waitFor(async () => expect((await look()).isChoosing).toBe(false));
  expect(asked).toContain("daughter is called Mia");
  expect(await titles()).toEqual(["Mia's school play", "Water the plants"]);

  // As the time comes it says how long there is, and what's over goes away.
  says = "None of these";
  vi.setSystemTime(new Date("2026-12-22T21:35:00Z"));
  expect((await look()).watched.map(({ when }) => when)).toEqual([
    "4:20 PM, in 45 minutes",
    "4:00 PM, in 25 minutes",
  ]);
  vi.setSystemTime(new Date("2026-12-22T23:00:00Z"));
  expect(await titles()).toEqual(["Take the bins out"]);
});
