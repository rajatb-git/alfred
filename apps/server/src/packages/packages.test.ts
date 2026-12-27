import type { PackagesListResult, PackagesState } from "@alfred/shared";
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
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import "../tools";
import { checkPackages } from "./check";
import { packageRoutes } from "./routes";
import { listPackages, savePackage } from "./store";
import { packagesListTool } from "./tools";

const HOME = "alex@fernhill.example";
let pushed: { title: string; body: string }[] = [];
let calls = 0;

beforeEach(() => {
  pushed = [];
  calls = 0;
  clearAccessTokens();
  setGoogleFetch(createFakeGoogleWorld().google.fetcher);
  setPushSend((async (_sub: unknown, payload: string) => {
    pushed.push(JSON.parse(payload));
    return { statusCode: 201, body: "", headers: {} };
  }) as never);
  setModelOverride(
    scriptedModel((prompt, options) => {
      calls++;
      return defaultFakeScript(prompt, options);
    }),
    [FAKE_MODEL_INFO],
  );
});

afterEach(() => {
  setGoogleFetch(null);
  setPushSend(null);
  setModelOverride(null);
});

async function setup() {
  const h = await createHarness({
    env: { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" },
    routes: [packageRoutes, pushRoutes],
  });
  const { db } = h.services;
  await h.request(
    "/api/push/subscriptions",
    json({ endpoint: "https://push.example.com/1", keys: { p256dh: "k", auth: "a" } }),
  );
  const turnOn = async () => {
    const res = await h.request("/api/packages", {
      ...json({ enabled: true, timezone: "Europe/London" }),
      method: "PUT",
    });
    // The first look carries on after the answer; this waits for it.
    await checkPackages(db);
    return res;
  };
  const connect = () =>
    saveAccount(db, { email: HOME, name: "Alex", scopes: [], refreshToken: `refresh-${HOME}` });
  return { h, db, turnOn, connect };
}

const parcel = {
  sender: "Shop",
  status: "shipped" as const,
  updatedAt: new Date().toISOString(),
  account: HOME,
  threadId: "t",
};

describe("reading shipping emails", () => {
  it("needs a Google account, and does nothing until it's switched on", async () => {
    const { h, db, turnOn, connect } = await setup();
    await checkPackages(db);
    expect(calls).toBe(0);
    const refused = await turnOn();
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toMatch(/Connect a Google account or iCloud Mail first/);
    await connect();
    expect((await turnOn()).status).toBe(200);
    expect(await listPackages(db)).toHaveLength(2);
    const { enabled, checkedAt } = (await (
      await h.request("/api/packages")
    ).json()) as PackagesState;
    expect(enabled && checkedAt).toBeTruthy();
  });

  it("follows an order over its emails, drops made-up numbers, and reads each email once", async () => {
    const { db, turnOn, connect } = await setup();
    await connect();
    await turnOn();
    const [open, done] = await listPackages(db);
    expect(open).toMatchObject({ sender: "Ridgeline Outdoor", status: "out_for_delivery" });
    expect(open?.tracking).toBeUndefined();
    expect(done).toMatchObject({ sender: "Clay & Kiln", order: "CK-20418", status: "delivered" });
    expect(done?.carrier).toBeUndefined();
    // It came before tracking was switched on, so it's no news.
    expect(pushed).toEqual([]);

    const before = calls;
    await checkPackages(db);
    expect(calls).toBe(before);
  });

  it("notifies once when something is delivered", async () => {
    const { db, turnOn, connect } = await setup();
    await connect();
    await turnOn();
    // As if it had been on for two days, with yesterday's emails still to read.
    await db.execute(
      `UPDATE settings SET value = json_set(value, '$.since', '2020-01-01T00:00:00.000Z') WHERE key = 'packages'`,
    );
    await db.execute("DELETE FROM package_emails");
    await db.execute("DELETE FROM packages");
    await checkPackages(db);
    expect(pushed).toEqual([
      expect.objectContaining({
        title: "Package delivered",
        body: "Clay & Kiln: Two stoneware mugs",
        url: "/settings/packages",
      }),
    ]);
  });

  it("tries again later when the model can't be reached", async () => {
    const { h, turnOn, connect } = await setup();
    await connect();
    setModelOverride(
      scriptedModel(() => {
        throw new Error("connect ECONNREFUSED");
      }),
      [FAKE_MODEL_INFO],
    );
    await turnOn();
    const failed = (await (await h.request("/api/packages")).json()) as PackagesState;
    expect(failed.error).toMatch(/Check that Ollama is running/);
    setModelOverride(scriptedModel(defaultFakeScript), [FAKE_MODEL_INFO]);
    const now = await h.request("/api/packages/check", { method: "POST" });
    expect(((await now.json()) as PackagesState).packages).toHaveLength(2);
  });
});

describe("telling parcels apart", () => {
  it("matches by number first, then the only open one from that shop", async () => {
    const { db } = await setup();
    await savePackage(db, { ...parcel, order: "A-1001", items: "Lamp" });
    await savePackage(db, { ...parcel, order: "A-1002", items: "Rug" });
    // The carrier's number joins the order it names.
    await savePackage(db, { ...parcel, order: "A-1001", tracking: "TRACK1" });
    const byNumber = await savePackage(db, { ...parcel, tracking: "TRACK1", status: "delivered" });
    expect(byNumber.delivered).toBe(true);
    // No number, and only the rug is still on its way.
    await savePackage(db, { ...parcel, status: "out_for_delivery" });
    const list = await listPackages(db);
    expect(list.map(({ items, status }) => [items, status])).toEqual([
      ["Rug", "out_for_delivery"],
      ["Lamp", "delivered"],
    ]);
    // Hearing it again is no news.
    expect(
      (await savePackage(db, { ...parcel, tracking: "TRACK1", status: "delivered" })).delivered,
    ).toBe(false);
  });

  it("keeps two parcels of one order apart when their tracking numbers differ", async () => {
    const { db } = await setup();
    await savePackage(db, { ...parcel, order: "A-1001", tracking: "TRACK1" });
    await savePackage(db, { ...parcel, order: "A-1001", tracking: "TRACK2" });
    expect(await listPackages(db)).toHaveLength(2);
  });
});

describe("what's arriving", () => {
  it("says when each is due where the owner is", async () => {
    const { h, db, turnOn, connect } = await setup();
    await connect();
    await turnOn();
    const now = new Date();
    const day = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString().slice(0, 10);
    await savePackage(db, { ...parcel, sender: "Late", expected: day(-2) });
    await savePackage(db, { ...parcel, sender: "Soon", expected: day(1) });
    const requestContext = makeRequestContext({
      threadId: "t",
      modelId: "fake",
      think: false,
      toolsets: ["packages"],
      timezone: "UTC",
      now,
    });
    const run = packagesListTool.execute as unknown as (
      input: object,
      context: object,
    ) => Promise<PackagesListResult>;
    const { packages } = await run({}, { requestContext });
    const due = Object.fromEntries(packages.map((p) => [p.sender, p.arrives]));
    expect(due).toMatchObject({ Late: "2 days late", Soon: "tomorrow" });
    expect(due["Clay & Kiln"]).toBeUndefined();

    const late = packages.find((p) => p.sender === "Late")!;
    expect((await h.request(`/api/packages/${late.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await listPackages(db)).some((p) => p.sender === "Late")).toBe(false);
  });
});
