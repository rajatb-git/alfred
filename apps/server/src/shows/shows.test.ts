import type {
  ShowRecord,
  ShowSuggestResult,
  ShowsListResult,
  ShowUpdateResult,
} from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeRequestContext } from "../agent/context";
import type { Db } from "../db/client";
import { setPushSend } from "../push/push";
import { pushRoutes } from "../push/routes";
import { fakeWeb } from "../testing/fake-web";
import { createHarness, type Harness, json } from "../testing/harness";
import { clearLive } from "../trips/live";
import { setWebOverride } from "../web/override";
import { checkShows, lookForNews } from "./check";
import { showRoutes } from "./routes";
import { findShow, keepShow, newsOf, upNext } from "./store";
import { serviceName } from "./tmdb";
import { showsListTool, showsSuggestTool, showsUpdateTool } from "./tools";

let h: Harness;
let db: Db;

beforeEach(async () => {
  clearLive();
  setWebOverride(fakeWeb);
  h = await createHarness({ routes: [showRoutes, pushRoutes] });
  db = h.services.db;
  await h.request("/api/shows/key", { ...json({ key: "good-key" }), method: "PUT" });
});
afterEach(() => {
  vi.useRealTimers();
  setPushSend(null);
  setWebOverride({});
});

const requestContext = makeRequestContext({
  threadId: "t1",
  modelId: "m",
  think: false,
  toolsets: ["shows"],
  timezone: "UTC",
  now: new Date(),
});
const update = (input: object) =>
  showsUpdateTool.execute!(
    input as never,
    { requestContext } as never,
  ) as Promise<ShowUpdateResult>;
const suggest = async (input = {}) =>
  ((await showsSuggestTool.execute!(input, { requestContext } as never)) as ShowSuggestResult)
    .suggestions;
const patch = async (id: string, body: object) =>
  (await h.request(`/api/shows/${id}`, { ...json(body), method: "PATCH" })).json();

describe("the key", () => {
  it("is tried before it's kept, and never given back", async () => {
    const wrong = { ...json({ key: "short" }), method: "PUT" };
    const refused = await h.request("/api/shows/key", wrong);
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toMatch(/turned the key down/);
    expect(await (await h.request("/api/shows")).text()).not.toContain("good-key");
  });
});

describe("where the owner is with a series", () => {
  it("counts what's waiting over the seasons, and moves on an episode at a time", async () => {
    const { show } = await update({ title: "harbour lights", season: 1 });
    expect(show).toMatchObject({ status: "watching", waiting: 4, seen: { season: 1, episode: 8 } });
    expect(show?.says).toBe("Season 2, episode 1 is next. 4 episodes are waiting, on Netflix.");

    const { shows } = await patch("series-101", { sawNext: true });
    expect(shows[0]).toMatchObject({ waiting: 3, seen: { season: 2, episode: 1 } });
    const caughtUp = await update({ title: "Harbour Lights", season: 2, episode: 4 });
    expect(caughtUp.show?.says).toMatch(
      /^You're up to date\. Season 2, episode 5 comes \w+, \w+ \d+ \(in \d days\)\.$/,
    );
    expect(caughtUp.show?.upNext).toBeUndefined();
  });

  it("knows when it's all seen, and doesn't take a season that never was", async () => {
    await update({ title: "The Long Winter", status: "watching", season: 3, episode: 5 });
    const { shows } = await patch("series-102", { sawNext: true });
    expect(shows[0]).toMatchObject({ status: "watched", waiting: 0 });
    expect(shows[0].says).toBe("You've seen all of it. It has ended.");
    const { error } = await update({ title: "The Long Winter", season: 7 });
    expect(error).toMatch(/^The Long Winter has 3 seasons\./);
  });

  it("goes back to where they were after a wrong tap", async () => {
    await update({ title: "Harbour Lights", status: "watching" });
    await patch("series-101", { sawNext: true });
    const fresh = await patch("series-101", { status: "watching", seen: null });
    expect(fresh.shows[0]).toMatchObject({ status: "watching", waiting: 12 });
    await patch("series-101", { status: "watching", seen: { season: 1, episode: 3 } });
    await patch("series-101", { status: "watched" });
    const undo = { status: "watching", seen: { season: 1, episode: 3 } };
    expect((await patch("series-101", undo)).shows[0]).toMatchObject({ ...undo, waiting: 9 });
  });

  it("asks which one, and writes nothing down until it's known", async () => {
    const unsure = await update({ title: "Nightfall", status: "want" });
    expect(unsure.choices?.map(({ year }) => year)).toEqual([2018, 1996]);
    const list = async () =>
      ((await showsListTool.execute!({}, { requestContext } as never)) as ShowsListResult).shows;
    expect(await list()).toEqual([]);
    expect((await update({ title: "Nightfall", year: 1996, status: "want" })).show?.year).toBe(
      1996,
    );
    // One that only sounds like it isn't taken either.
    expect((await update({ title: "Harbour", status: "want" })).choices).toHaveLength(1);
    expect(await list()).toHaveLength(1);
    expect((await update({ title: "Nightfall", status: "remove" })).removed).toBe("Nightfall");
    expect(await list()).toEqual([]);
  });
});

describe("news", () => {
  /** As if it had last been looked at when only this was known. */
  const asOf = async (id: string, change: Partial<ShowRecord["facts"]>, told: string[] = []) => {
    const { show } = (await findShow(db, id))!;
    await keepShow(db, { ...show, facts: { ...show.facts, ...change } }, told);
    clearLive();
  };

  it("tells of a new episode once, and only when they're caught up", async () => {
    await update({ title: "Harbour Lights", season: 2, episode: 3 });
    // It was out already when they added it.
    expect(await lookForNews(db)).toEqual([]);
    await asOf("series-101", { last: { season: 2, episode: 3, airs: "2026-01-01" } });
    expect(await lookForNews(db)).toEqual([
      "Season 2, episode 4 of Harbour Lights is out, on Netflix.",
    ]);
    expect(await lookForNews(db)).toEqual([]);

    await update({ title: "Harbour Lights", season: 1, episode: 2 });
    await asOf("series-101", {});
    expect(await lookForNews(db)).toEqual([]);
  });

  it("tells those who finished a season of the next one", async () => {
    await update({ title: "Harbour Lights", season: 1 });
    await asOf("series-101", { last: { season: 1, episode: 8, airs: "2025-01-01" } });
    expect(await lookForNews(db)).toEqual([
      "Season 2 of Harbour Lights has begun: 4 episodes are out, on Netflix.",
    ]);
    const { show } = (await findShow(db, "series-101"))!;
    const next = { season: 3, episode: 1, airs: "2027-03-05" };
    const news = newsOf({ ...show, facts: { ...show.facts, next } }, "2027-01-01", []);
    expect(news.map(({ says }) => says)).toContain(
      "Season 3 of Harbour Lights starts Fri, Mar 5, on Netflix.",
    );
  });

  it("tells when a film they want can be watched, on a service they have", async () => {
    const { show } = await update({ title: "Paper Moons", status: "want" });
    expect(show?.says).toBe("You can watch it on Max.");
    await asOf("film-201", { services: [] });
    await h.request("/api/shows/settings", { ...json({ services: ["Netflix"] }), method: "PUT" });
    expect(await lookForNews(db)).toEqual(["Paper Moons is out."]);
    await asOf("film-201", { services: [] }, ["out"]);
    await h.request("/api/shows/settings", { ...json({ services: ["Max"] }), method: "PUT" });
    expect(await lookForNews(db)).toEqual(["Paper Moons can be watched now, on Max."]);
  });

  it("goes to the owner's devices once a day, late in the afternoon", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const pushed: { body: string; url: string }[] = [];
    setPushSend((async (_sub: unknown, payload: string) => {
      pushed.push(JSON.parse(payload));
      return { statusCode: 201, body: "", headers: {} };
    }) as never);
    const keys = { p256dh: "k", auth: "a" };
    await h.request(
      "/api/push/subscriptions",
      json({ endpoint: "https://push.example.com/1", keys }),
    );
    await update({ title: "Harbour Lights", season: 2, episode: 3 });
    await asOf("series-101", { last: { season: 2, episode: 3, airs: "2026-01-01" } });
    vi.setSystemTime(new Date(`${new Date().toISOString().slice(0, 10)}T09:00:00Z`));
    await checkShows(db);
    expect(pushed).toEqual([]);
    vi.setSystemTime(new Date(`${new Date().toISOString().slice(0, 10)}T17:05:00Z`));
    await checkShows(db);
    await checkShows(db);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toMatchObject({
      body: "Season 2, episode 4 of Harbour Lights is out, on Netflix.",
      url: "/shows",
    });
  });

  it("starts at the first episode of a series they haven't begun", async () => {
    const { show } = await update({ title: "Saltmarsh", status: "want" });
    expect(show?.says).toBe("One season is out, on Hulu.");
    expect(upNext(show!)).toEqual({ season: 1, episode: 1 });
  });
});

describe("recommendations", () => {
  it("come from what they liked, say why, and leave out what they've seen or turned down", async () => {
    expect(await suggest()).toBeUndefined();
    await update({ title: "Harbour Lights", status: "watching", rating: "loved" });
    await update({ title: "The Long Winter", status: "watched", rating: "liked" });
    await update({ title: "Paper Moons", status: "watched" });
    const [first, second, ...others] = (await suggest())!;
    expect(first).toMatchObject({
      title: "Saltmarsh",
      why: "Because you loved Harbour Lights and The Long Winter.",
      services: ["Hulu"],
    });
    expect(second).toMatchObject({
      title: "The Clockmaker",
      why: "Because you picked Paper Moons.",
    });
    expect(others).toEqual([]);
    const more = await h.request("/api/shows/suggestions?skip=series-103,series-9");
    expect((await more.json()).map(({ title }: { title: string }) => title)).toEqual([
      "The Clockmaker",
    ]);
    expect(await suggest({ kind: "film", max_minutes: 90 })).toBeUndefined();

    await h.request("/api/shows/settings", {
      ...json({ dismiss: "series-103" }),
      method: "PUT",
    });
    expect((await suggest())?.map(({ title }) => title)).toEqual(["The Clockmaker"]);
  });

  it("don't come from what they disliked", async () => {
    await update({ title: "Harbour Lights", status: "stopped", rating: "disliked" });
    expect(await suggest()).toBeUndefined();
  });

  it("know a service by one name", () => {
    expect(serviceName("Netflix Standard with Ads")).toBe("Netflix");
    expect(serviceName("Max Amazon Channel")).toBe("Max");
    expect(serviceName("Amazon Prime Video with Ads")).toBe("Amazon Prime Video");
  });
});
