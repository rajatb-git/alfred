import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { saveAccount } from "../google/accounts";
import { setGoogleFetch } from "../google/http";
import { setHomeFetch } from "../home/connection";
import { OWNER } from "../home/owner";
import { setPushSend } from "../push/push";
import { pushRoutes } from "../push/routes";
import { SETTING, setSetting } from "../settings/store";
import { createFakeGoogle } from "../testing/fake-google";
import { createHarness, json } from "../testing/harness";
import { clearLive } from "../trips/live";
import { setWebOverride } from "../web/override";
import { birthdaysSoon, tellOfBirthdays } from "./birthdays";
import { tellToLeave } from "./leave";
import { briefRoutes } from "./routes";

const ZONE = "America/Chicago";
const at = (time: string) => vi.setSystemTime(new Date(`2026-12-28T${time}:00-06:00`));
const ME = "alex@example.com";
let pushed: { title: string; body: string; url?: string }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  pushed = [];
  setPushSend((async (_sub: unknown, payload: string) => {
    pushed.push(JSON.parse(payload));
    return { statusCode: 201, body: "", headers: {} };
  }) as never);
});
afterEach(() => {
  vi.useRealTimers();
  clearLive();
  setWebOverride({});
  setPushSend(null);
  setGoogleFetch(null);
  setHomeFetch(null);
});

async function setup(answers: { events?: object[]; people?: object[] }) {
  const google = createFakeGoogle();
  setGoogleFetch(google.fetcher);
  google.on("GET", /calendarList$/, () => ({
    items: [{ id: ME, primary: true, accessRole: "owner" }],
  }));
  google.on("GET", /\/events$/, () => ({ items: answers.events ?? [] }));
  google.on("GET", /connections$/, () => ({ connections: answers.people ?? [] }));
  const h = await createHarness({
    routes: [briefRoutes, pushRoutes],
    env: { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" },
  });
  const { db } = h.services;
  const keys = { p256dh: "k", auth: "a" };
  await h.request(
    "/api/push/subscriptions",
    json({ endpoint: "https://push.example.com/1", keys }),
  );
  const turnOn = (name: string) =>
    h.request(`/api/brief/notices/${name}`, {
      ...json({ enabled: true, timezone: ZONE }),
      method: "PUT",
    });
  return { h, db, turnOn };
}

const connect = (db: Db) =>
  saveAccount(db, {
    email: ME,
    scopes: ["https://www.googleapis.com/auth/contacts.readonly"],
    refreshToken: `refresh-${ME}`,
  });

describe("time to leave", () => {
  const event = (id: string, time: string, location?: string) => ({
    id,
    status: "confirmed",
    summary: id,
    location,
    start: { dateTime: `2026-12-28T${time}:00-06:00` },
    end: { dateTime: `2026-12-28T23:00:00-06:00` },
  });

  it("says once when to leave, by the traffic at the time, and only for real addresses", async () => {
    at("08:00");
    const { db, turnOn } = await setup({
      events: [
        event("Dentist", "10:00", "12 Oak St, Austin"),
        event("Review", "10:00", "Room 2, 3rd floor"),
        event("Call", "10:00", "https://meet.example.com/a,b"),
        event("Standup", "10:00"),
      ],
    });
    expect((await (await turnOn("leave")).json()).error).toMatch(/Connect a Google account/);
    await connect(db);
    const home = { name: "Home", url: "http://ha.local:8123", token: seal("t"), connectedAt: "" };
    await setSetting(db, SETTING.homeAssistant, home);
    expect((await (await turnOn("leave")).json()).error).toMatch(/Google Maps key/);
    await setSetting(db, SETTING.googleMaps, { key: seal("k") });
    expect((await turnOn("leave")).status).toBe(200);

    setHomeFetch(async () =>
      Response.json([
        {
          entity_id: "person.owner",
          state: "home",
          attributes: { friendly_name: OWNER, latitude: 30.2, longitude: -97.7 },
        },
      ]),
    );
    let minutes = 20;
    const looks: string[] = [];
    setWebOverride({
      fetch: async (_url, options) => {
        looks.push(JSON.parse(options!.body!).destination.address);
        const route = {
          duration: `${minutes * 60}s`,
          staticDuration: "1200s",
          distanceMeters: 16_000,
        };
        return {
          status: 200,
          url: "",
          contentType: "application/json",
          body: Buffer.from(JSON.stringify({ routes: [route] })),
        } as never;
      },
    });
    await tellToLeave(db);
    // There's time, so Google isn't asked again at the next check.
    at("08:05");
    await tellToLeave(db);
    expect(looks).toEqual(["12 Oak St, Austin"]);
    expect(pushed).toEqual([]);

    minutes = 40;
    at("09:05");
    await tellToLeave(db);
    at("09:10");
    await tellToLeave(db);
    expect(pushed).toEqual([
      expect.objectContaining({
        title: "Leave by 9:15 AM for Dentist",
        body: "40 minutes by car, 20 more than usual. It starts at 10:00 AM. Tap for the way there.",
        url: expect.stringContaining("google.com/maps/dir"),
      }),
    ]);
  });
});

describe("birthdays", () => {
  const people = [
    { names: [{ displayName: "Priya" }], birthdays: [{ date: { year: 1987, month: 1, day: 4 } }] },
    { names: [{ displayName: "Sam" }], birthdays: [{ date: { month: 12, day: 28 } }] },
    { names: [{ displayName: "Ana" }], birthdays: [{ date: { month: 1, day: 9 } }] },
    { names: [{ displayName: "Nobody" }] },
  ];

  it("tells of each a week ahead, once, also over the new year", async () => {
    at("08:00");
    const { db, turnOn } = await setup({ people });
    expect((await turnOn("birthdays")).status).toBe(400);
    await connect(db);
    expect((await birthdaysSoon("2026-12-28")).map(({ says }) => says)).toEqual([
      "Sam's birthday is today.",
      "Priya turns 40 Mon, Jan 4 (in 7 days).",
    ]);
    await turnOn("birthdays");
    await tellOfBirthdays(db);
    expect(pushed).toEqual([]);
    at("09:00");
    await tellOfBirthdays(db);
    await tellOfBirthdays(db);
    expect(pushed.map(({ title }) => title)).toEqual(["Sam's birthday", "Priya's birthday"]);
  });
});
