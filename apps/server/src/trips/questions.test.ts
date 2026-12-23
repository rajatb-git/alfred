import type { TripResult } from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeRequestContext } from "../agent/context";
import { saveAccount } from "../google/accounts";
import type { GcalEvent } from "../google/calendar/format";
import { clearAccessTokens } from "../google/client";
import { setGoogleFetch } from "../google/http";
import { setModelOverride } from "../models/registry";
import { setPushSend } from "../push/push";
import { pushRoutes } from "../push/routes";
import { createFakeGoogle, type FakeGoogle } from "../testing/fake-google";
import { defaultFakeScript } from "../testing/fake-script";
import { fakeWeb } from "../testing/fake-web";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import "../tools";
import { setWebOverride } from "../web/override";
import { checkCalendar, looseQuestions } from "./questions";
import { addBooking, listTrips, type NewBooking, saveTrip } from "./store";
import { tripsAnswerTool, tripsListTool } from "./tools";

const ME = "me@home.example";
const ZONE = "America/Chicago";
const requestContext = makeRequestContext({
  threadId: "t",
  modelId: "fake",
  think: false,
  toolsets: ["trips"],
  timezone: ZONE,
  now: new Date(),
});
let google: FakeGoogle;
let events: GcalEvent[] = [];
let pushed: { title: string; body: string; url: string }[] = [];
let asked = 0;

const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** An event that's all day, to its last day. */
const allDay = (summary: string, from: number, to: number, extra: object = {}): GcalEvent => ({
  id: summary,
  summary,
  start: { date: day(from) },
  end: { date: day(to + 1) },
  htmlLink: `https://calendar.google.com/${encodeURIComponent(summary)}`,
  ...extra,
});
/** An event at a time in UTC, shown on a zone's clock. */
const timed = (summary: string, on: number, time: string, timeZone: string, extra: object = {}) =>
  ({
    ...allDay(summary, on, on),
    start: { dateTime: `${day(on)}T${time}:00Z`, timeZone },
    end: { dateTime: `${day(on)}T${time}:00Z`, timeZone },
    ...extra,
  }) as GcalEvent;

beforeEach(() => {
  events = [];
  pushed = [];
  asked = 0;
  clearAccessTokens();
  google = createFakeGoogle();
  google.on("GET", /calendarList$/, () => ({
    items: [{ id: "me", primary: true, accessRole: "owner", timeZone: ZONE }],
  }));
  google.on("GET", /\/events$/, () => ({ items: events }));
  setGoogleFetch(google.fetcher);
  setWebOverride({
    ...fakeWeb,
    fetch: async (url, options) => {
      const page = await fakeWeb.fetch(url, options);
      if (!url.includes("geocoding")) return page;
      const place = { latitude: 38.7, longitude: -9.1, timezone: "Europe/Lisbon" };
      return { ...page, body: Buffer.from(JSON.stringify({ results: [place] })) };
    },
  });
  setPushSend((async (_sub: unknown, payload: string) => {
    pushed.push(JSON.parse(payload));
    return { statusCode: 201, body: "", headers: {} };
  }) as never);
  setModelOverride(
    scriptedModel((prompt, options) => {
      asked++;
      return defaultFakeScript(prompt, options);
    }),
    [FAKE_MODEL_INFO],
  );
});

afterEach(() => {
  setGoogleFetch(null);
  setWebOverride({});
  setPushSend(null);
  setModelOverride(null);
});

async function setup(bookings: NewBooking[] = [], fromEmail = true) {
  const h = await createHarness({
    env: { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" },
    routes: [pushRoutes],
  });
  const { db, config } = h.services;
  await saveAccount(db, { email: ME, scopes: [], refreshToken: `refresh-${ME}` });
  await h.request(
    "/api/push/subscriptions",
    json({ endpoint: "https://push.example.com/1", keys: { p256dh: "k", auth: "a" } }),
  );
  const dates = { startsOn: day(20), endsOn: day(27) };
  const trip = { title: "Lisbon", destination: "Lisbon", ...dates, fromEmail };
  const { id } = await saveTrip(db, trip);
  for (const booking of bookings) await addBooking(db, id, booking);
  const check = () => checkCalendar(db, config.dataDir, ZONE);
  const now = async () => (await listTrips(db)).find((t) => t.id === id)!;
  const texts = async () => (await now()).questions.map((q) => q.text);
  // biome-ignore lint/suspicious/noExplicitAny: the tool is called directly, as Mastra would
  const run = (tripsAnswerTool as any).execute;
  const answer = (question: string, said: string): Promise<TripResult> =>
    run({ question, answer: said }, {});
  return { db, id, check, now, texts, answer };
}

const flight = {
  kind: "flight" as const,
  title: "TP 202",
  from: "Newark",
  to: "Lisbon",
  start: `${day(20)}T17:30`,
  threadId: "t1",
};
const hotel = {
  kind: "stay" as const,
  title: "Memmo Alfama Hotel",
  city: "Lisbon",
  start: `${day(21)}T15:00`,
  end: `${day(27)}T12:00`,
  threadId: "t2",
};

describe("when mail and calendar agree", () => {
  it("asks nothing, whichever clock the event is on, and links the event", async () => {
    const lunch = { kind: "food" as const, title: "Ramiro", start: `${day(22)}T13:00` };
    const { check, now } = await setup([flight, hotel, lunch]);
    events = [
      // 5:35 PM in Newark, on its own zone's clock: close enough to 5:30.
      timed("TP202 Newark to Lisbon", 20, "22:35", "America/New_York"),
      // Over the nights, as many people write it, so its last day is the one before check-out.
      allDay("Memmo Alfama", 21, 26),
      // 1 PM in Lisbon, written on the clock at home.
      timed("Ramiro", 22, "13:00", ZONE),
    ];
    // Lisbon is on UTC in winter only, so the third would differ in summer.
    const offset = new Date(`${day(22)}T13:00:00Z`).toLocaleTimeString("en-GB", {
      timeZone: "Europe/Lisbon",
    });
    if (offset.startsWith("14")) events[2] = timed("Ramiro", 22, "12:00", ZONE);
    expect(await check()).toEqual([]);
    const trip = await now();
    expect(trip.questions).toEqual([]);
    expect(trip.bookings.every((b) => String(b.calendar).startsWith("https://"))).toBe(true);
    expect(pushed).toEqual([]);
    // Everything was matched by its number or name, so there was nothing to ask the model.
    expect(asked).toBe(0);
  });

  it("fills in from the calendar what the email left out", async () => {
    const { check, now } = await setup([
      { ...flight, start: day(20) },
      { ...hotel, end: undefined },
    ]);
    events = [
      timed("Flight TP 202", 20, "22:30", "America/New_York"),
      allDay("Memmo Alfama Hotel", 21, 27),
    ];
    await check();
    const { bookings, questions } = await now();
    expect(bookings.map((b) => [b.start, b.end])).toEqual([
      [`${day(20)}T17:30`, `${day(20)}T17:30`],
      [`${day(21)}T15:00`, day(27)],
    ]);
    expect(questions).toEqual([]);
  });
});

describe("when they don't agree", () => {
  it("asks once, keeps the email's time until then, and does what the owner says", async () => {
    const { check, now, texts, answer } = await setup([flight, hotel]);
    events = [
      timed("TP 202", 20, "23:45", "America/New_York"),
      allDay("Memmo Alfama Hotel", 22, 27),
    ];
    await check();
    const [first, second] = await texts();
    expect(first).toMatch(
      /^For TP 202, the email says .* at 5:30 PM, but your calendar says .* at 6:45 PM\./,
    );
    expect(second).toMatch(
      /^For Memmo Alfama Hotel, the email says .* to .*, but your calendar says/,
    );
    await check();
    expect(pushed).toHaveLength(1);
    expect(pushed[0]?.body).toMatch(/^2 things to check\. For TP 202/);

    const { questions, bookings } = await now();
    expect(bookings[0]?.start).toBe(`${day(20)}T17:30`);
    // Whoever asks about the flight in a chat hears that it isn't certain.
    // biome-ignore lint/suspicious/noExplicitAny: the tool is called directly, as Mastra would
    const listed = await (tripsListTool as any).execute({}, { requestContext });
    expect(listed.notCertain).toMatch(/ask them.*For TP 202, the email says/);
    expect(listed.trips[0].bookings[0].notCertain).toBe(first);
    expect((await answer(questions[0]!.id, "the later one")).error).toMatch(/^Pick one of: /);
    await answer(questions[0]!.id, questions[0]!.options[1]!);
    await answer(questions[1]!.id, questions[1]!.options[0]!);
    const after = await now();
    expect(after.bookings.map((b) => b.start)).toEqual([`${day(20)}T18:45`, `${day(21)}T15:00`]);
    // The hotel still differs, but that's settled.
    await check();
    expect(await texts()).toEqual([]);
    expect((await answer(questions[0]!.id, "yes")).error).toMatch(/settled already/);
    // A newer time in the calendar is a new question.
    events[0] = timed("TP 202", 20, "20:00", "America/New_York");
    await check();
    expect(await texts()).toHaveLength(1);
    // It goes away by itself once the two agree.
    events[0] = timed("TP 202", 20, "23:45", "America/New_York");
    await check();
    expect(await texts()).toEqual([]);
  });

  it("asks for a time or a last day that neither one gives", async () => {
    const { check, now, answer } = await setup([
      { ...flight, start: day(20) },
      { ...hotel, end: undefined },
    ]);
    await check();
    const { questions, bookings } = await now();
    expect(bookings.map((b) => b.calendar)).toEqual([false, false]);
    expect(questions.map((q) => q.input)).toEqual(["time", "date"]);
    expect((await answer(questions[0]!.id, "evening")).error).toMatch(/24-hour clock/);
    expect((await answer(questions[1]!.id, day(20))).error).toMatch(/after the check-in/);
    await answer(questions[0]!.id, "9:05");
    await answer(questions[1]!.id, day(28));
    const after = await now();
    expect(after.bookings[0]?.start).toBe(`${day(20)}T09:05`);
    expect(after.endsOn).toBe(day(28));
    await check();
    expect((await now()).questions).toEqual([]);
  });
});

describe("what's only in the calendar", () => {
  it("asks about an event the owner wrote, and adds it only if they say so", async () => {
    const { check, now, answer } = await setup([hotel]);
    events = [
      timed("Fado night", 23, "20:00", "Europe/Lisbon", { location: "Alfama, Lisbon tour" }),
      timed("TP 209 to Newark", 27, "14:00", "Europe/Lisbon"),
      timed("Dentist", 23, "15:00", ZONE),
      allDay("Conference", 60, 62),
    ];
    await check();
    const { questions } = await now();
    expect(questions.map((q) => q.text.split("”")[0])).toEqual([
      "Your calendar has “Fado night",
      "Your calendar has “TP 209 to Newark",
    ]);
    await answer(questions[0]!.id, "no");
    await answer(questions[1]!.id, "Yes");
    await check();
    const after = await now();
    expect(after.questions).toEqual([]);
    expect(after.bookings.map((b) => b.title)).toEqual(["Memmo Alfama Hotel", "TP 209"]);
    // Each event was read by the model once.
    expect(asked).toBe(3);
  });

  it("asks again about a flight that can be checked in for, unless the answer was no", async () => {
    const { db, check } = await setup();
    events = [timed("TP 209 to Newark", 0, "23:59", ZONE)];
    const asked = async () =>
      (await db.execute("SELECT id, question FROM trip_questions WHERE answered = 0")).rows;
    await check();
    const [question] = await asked();
    expect(String(question!.question)).toContain("Check-in should be open. Your calendar has");
    // As if they had said no when it was first asked.
    await db.execute("UPDATE trip_questions SET answered = 1, key = replace(key, ' due', '')");
    await check();
    expect(await asked()).toEqual([]);
  });

  it("adds what Google made from a booking email, and doesn't bring it back once it's removed", async () => {
    const { db, check, now } = await setup([hotel]);
    events = [
      timed("Flight TP 202 to Lisbon", 20, "22:30", "America/New_York", {
        eventType: "fromGmail",
      }),
    ];
    await check();
    const added = (await now()).bookings[0];
    expect(added).toMatchObject({ kind: "flight", title: "TP 202", to: "Lisbon" });
    expect(added?.from).toBeUndefined();
    expect((await now()).questions).toEqual([]);
    await db.execute({ sql: "DELETE FROM trip_bookings WHERE id = ?", args: [added!.id] });
    await check();
    expect((await now()).bookings).toHaveLength(1);
  });

  it("asks whether days away are a trip, and which dates are right for one that's there", async () => {
    const { db, check, now, answer } = await setup([], false);
    events = [allDay("Oslo with Jo", 50, 55), allDay("Lisbon with Jo", 21, 28)];
    await check();
    const [oslo] = await looseQuestions(db);
    expect(oslo?.text).toMatch(/Oslo with Jo.*Is it a trip/);
    const { trip } = await answer(oslo!.id, "Yes, add the trip");
    expect(trip).toMatchObject({ title: "Oslo", startsOn: day(50), endsOn: day(55) });
    const [dates] = (await now()).questions;
    expect(dates?.text).toMatch(/^The trip is .* but your calendar has “Lisbon with Jo”/);
    await answer(dates!.id, dates!.options[1]!);
    expect(await now()).toMatchObject({ title: "Lisbon", startsOn: day(21), endsOn: day(28) });
    await check();
    expect(await looseQuestions(db)).toEqual([]);
    expect((await now()).questions).toEqual([]);
  });
});

describe("stays that don't fit", () => {
  it("asks about two for the same nights, and never guesses which one goes", async () => {
    const other = { ...hotel, title: "Casa Azul", start: day(22), end: day(25) };
    const { check, now, answer } = await setup([hotel, other]);
    await check();
    const [both] = (await now()).questions;
    expect(both?.text).toMatch(/two places to stay for the same nights/);
    // Two options start with "Only".
    expect((await answer(both!.id, "only")).error).toMatch(/^Pick one of/);
    expect((await now()).bookings).toHaveLength(2);
    await answer(both!.id, "Only Casa Azul");
    expect((await now()).bookings.map((b) => b.title)).toEqual(["Casa Azul"]);
  });

  it("asks about a city nothing else mentions, and moves it to a trip of its own", async () => {
    const porto = { ...hotel, title: "Torel", city: "Porto", start: day(27), end: day(29) };
    const { db, check, now, answer } = await setup([flight, hotel, porto]);
    await check();
    const { questions, id } = await now();
    expect(questions.map((q) => q.text)).toContainEqual(
      "Torel is in Porto, which nothing else on this trip mentions. Is it part of Lisbon?",
    );
    const question = questions.find((q) => q.text.startsWith("Torel"))!;
    const { trip } = await answer(question.id, "No, it's another trip");
    expect(trip).toMatchObject({ title: "Porto", startsOn: day(27), endsOn: day(29) });
    expect(trip?.id).not.toBe(id);
    expect((await now()).endsOn).toBe(day(27));
    expect(await listTrips(db)).toHaveLength(2);
  });
});

it("says why it couldn't look, and drops nothing it knew", async () => {
  const { check, now } = await setup([flight]);
  events = [timed("TP 202", 20, "23:45", "America/New_York")];
  await check();
  google.on("GET", /\/events$/, () => google.json(500, {}));
  expect(await check()).toEqual([expect.stringMatching(/^me@home\.example's calendar: Google is/)]);
  const { questions, bookings } = await now();
  expect(questions).toHaveLength(1);
  expect(bookings[0]?.calendar).toBeTruthy();
});
