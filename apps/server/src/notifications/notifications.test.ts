import { EventEmitter } from "node:events";
import type { NotificationSource } from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { saveHome, setHomeFetch } from "../home/connection";
import { setModelOverride } from "../models/registry";
import { addSubscription, removeSubscription, setPushSend } from "../push/push";
import { createFakeHomeAssistant } from "../testing/fake-home-assistant";
import { defaultFakeScript } from "../testing/fake-script";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { handleMessage } from "./handle";
import { setMqttConnect, settled } from "./listener";
import { notificationRoutes } from "./routes";
import { addLogEntry, listLog, notificationsRecord, saveNotifications } from "./store";

const settings = {
  brokerUrl: "mqtt://broker.local:1883",
  username: "alfred",
  sources: [],
  phone: "",
  timezone: "America/Chicago",
};

describe("notification settings", () => {
  it("keeps the password sealed and never in the record", async () => {
    const { db } = (await createHarness()).services;
    const saved = await saveNotifications(db, { ...settings, password: "s3cret" });
    expect(saved.password).not.toBe("s3cret");
    expect(saved.password?.startsWith("v1.")).toBe(true);
    const record = notificationsRecord(saved);
    expect(record.hasPassword).toBe(true);
    expect(record).not.toHaveProperty("password");
    const again = await saveNotifications(db, { ...settings, password: "" });
    expect(notificationsRecord(again).hasPassword).toBe(true);
  });

  it("keeps the newest 500 log rows", async () => {
    const { db } = (await createHarness()).services;
    for (let i = 0; i < 505; i++) {
      await addLogEntry(db, {
        sourceName: "Frigate",
        topic: "frigate/reviews",
        receivedAt: new Date().toISOString(),
        title: `Note ${i}`,
        message: "",
        action: "dropped",
        reason: "Test",
      });
    }
    const log = await listLog(db, 1000);
    expect(log).toHaveLength(500);
    expect(log[0]?.title).toBe("Note 504");
  });
});

describe("handling a message", () => {
  const frigate = (id: string, objects: string[]) =>
    JSON.stringify({
      type: "new",
      after: {
        id,
        camera: "front_door",
        severity: "alert",
        data: { objects, zones: ["porch"], detections: [`${id}-det`] },
      },
    });

  async function setup(sources: Partial<NotificationSource>[], connectHome = true) {
    const sent: string[] = [];
    setPushSend((async (_sub: unknown, payload: string) => {
      sent.push(payload);
      return { statusCode: 201, body: "", headers: {} };
    }) as never);
    const ha = createFakeHomeAssistant({ token: "good-token" });
    setHomeFetch(ha.fetch);
    setModelOverride(scriptedModel(defaultFakeScript), [FAKE_MODEL_INFO]);
    const h = await createHarness();
    const { db } = h.services;
    await addSubscription(
      db,
      { endpoint: "https://push.example.com/1", keys: { p256dh: "k", auth: "a" } },
      "phone",
    );
    if (connectHome) await saveHome(db, { url: "http://ha.local:8123", token: "good-token" });
    await saveNotifications(db, {
      brokerUrl: "mqtt://broker.local:1883",
      username: "",
      phone: "",
      timezone: "America/Chicago",
      sources: sources.map((s, i) => ({
        name: `Source ${i + 1}`,
        topic: "frigate/reviews",
        kind: "frigate",
        rules: "People matter; cars don't.",
        homeAssistant: false,
        ...s,
      })),
    });
    return { db, sent, ha };
  }

  afterEach(() => {
    setPushSend(null);
    setHomeFetch(null);
    setModelOverride(null);
  });

  it("rewrites a person at the door and sends it to the app, and Home Assistant when asked", async () => {
    const { db, sent, ha } = await setup([{ homeAssistant: true }]);
    const entry = await handleMessage(db, "frigate/reviews", frigate("r1", ["person"]));
    expect(entry).toMatchObject({
      action: "rewritten",
      sentTitle: "Someone at the door",
      delivered: "Alfred on 1 device and Home Assistant",
    });
    expect(sent[0]).toContain('"title":"Someone at the door"');
    expect(ha.notifications).toHaveLength(1);
    // Alfred keeps the snapshot so its own notification can show it.
    const image = JSON.parse(sent[0] ?? "{}").image as string;
    expect(image).toMatch(/^\/api\/uploads\/upl_\w+\/content$/);
  });

  it("drops a car without sending anything", async () => {
    const { db, sent } = await setup([{}]);
    const entry = await handleMessage(db, "frigate/reviews", frigate("r2", ["car"]));
    expect(entry?.action).toBe("dropped");
    expect(sent).toHaveLength(0);
  });

  it("lets the first source that matches take a message, once", async () => {
    const { db } = await setup([
      { topic: "portfolio/#", kind: "plain" },
      { topic: "portfolio/market", kind: "plain" },
    ]);
    await handleMessage(db, "portfolio/market", '{"title":"AAPL up 5%","message":"Above alert"}');
    const log = await listLog(db);
    expect(log).toHaveLength(1);
    expect(log[0]?.sourceName).toBe("Source 1");
  });

  it("opens the story when a news alert is tapped, in Alfred's and Home Assistant's", async () => {
    const { db, sent, ha } = await setup([
      { topic: "portfolio-dashboard/#", kind: "plain", homeAssistant: true },
    ]);
    // As the Portfolio Dashboard sends it.
    const news = {
      symbol: "AAPL",
      headline: "Apple raises its outlook",
      summary: "The company expects more.",
      source: "Example News",
      url: "https://news.example.com/apple-outlook",
      publishedAt: "2026-12-23T12:00:00Z",
      breaking: true,
      matchedKeywords: ["outlook"],
      title: "Breaking · AAPL",
      message: "Apple raises its outlook",
    };
    await handleMessage(db, "portfolio-dashboard/news", JSON.stringify(news));
    expect(JSON.parse(sent[0]!).url).toBe(news.url);
    const call = ha.calls.find(({ domain }) => domain === "notify");
    expect(call?.data).toMatchObject({ data: { clickAction: news.url, url: news.url } });
    // One with no page of its own opens the log.
    await handleMessage(db, "portfolio-dashboard/pnl", "Down 3% today");
    expect(JSON.parse(sent[1]!).url).toBe("/settings/notifications");
  });

  it("says why when nothing could be sent", async () => {
    const { db } = await setup(
      [{ topic: "portfolio/#", kind: "plain", homeAssistant: true }],
      false,
    );
    await removeSubscription(db, "https://push.example.com/1");
    const entry = await handleMessage(db, "portfolio/pnl", "Down 3% today");
    expect(entry?.action).toBe("not-sent");
    expect(entry?.reason).toMatch(/ No device .* Home Assistant isn't connected\.$/);
    expect(entry?.reason).not.toMatch(/Not sent/);
  });

  it("ignores a topic no source listens to", async () => {
    const { db } = await setup([{}]);
    expect(await handleMessage(db, "something/else", "hello")).toBeNull();
    expect(await listLog(db)).toHaveLength(0);
  });
});

describe("listening to the broker", () => {
  function fakeBroker() {
    const subscribed: string[] = [];
    let client: EventEmitter | undefined;
    const options: unknown[] = [];
    setMqttConnect(((url: string, opts: unknown) => {
      options.push({ url, opts });
      const c = Object.assign(new EventEmitter(), {
        subscribe: (topic: string) => subscribed.push(topic),
        end: () => undefined,
      });
      client = c;
      return c;
    }) as never);
    return {
      subscribed,
      options,
      emit: (...args: unknown[]) => client?.emit(...(args as [string])),
    };
  }

  const body = {
    brokerUrl: "mqtt://broker.local:1883",
    username: "alfred",
    password: "s3cret",
    phone: "",
    timezone: "America/Chicago",
    sources: [
      { name: "Frigate", topic: "frigate/reviews", kind: "frigate", rules: "Cars don't matter." },
      { name: "Portfolio", topic: "portfolio/#", kind: "plain", rules: "" },
    ],
  };

  afterEach(() => {
    setMqttConnect(null);
    setModelOverride(null);
  });

  it("saves, connects with the password, subscribes, and logs what comes in", async () => {
    const broker = fakeBroker();
    setModelOverride(scriptedModel(defaultFakeScript), [FAKE_MODEL_INFO]);
    const h = await createHarness({ routes: [notificationRoutes] });
    const res = await h.request("/api/notifications", json(body, "PUT"));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("s3cret");
    expect(JSON.parse(text).settings).toMatchObject({ hasPassword: true, username: "alfred" });
    expect(broker.options[0]).toMatchObject({ opts: { username: "alfred", password: "s3cret" } });

    broker.emit("connect");
    expect(broker.subscribed).toEqual(["frigate/reviews", "portfolio/#"]);
    expect((await (await h.request("/api/notifications")).json()).status).toEqual({
      connected: true,
    });

    broker.emit(
      "message",
      "frigate/reviews",
      Buffer.from(
        JSON.stringify({
          type: "new",
          after: { id: "b1", camera: "drive", data: { objects: ["car"] } },
        }),
      ),
    );
    await settled();
    const log = await (await h.request("/api/notifications/log")).json();
    expect(log[0]).toMatchObject({ sourceName: "Frigate", action: "dropped" });

    broker.emit(
      "error",
      Object.assign(new Error("Connection refused: Not authorized"), { code: 5 }),
    );
    expect((await (await h.request("/api/notifications")).json()).status).toEqual({
      connected: false,
      error: "The broker turned down the user name or password.",
    });
  });

  it("refuses an address that isn't MQTT, and tries a pasted message", async () => {
    fakeBroker();
    setModelOverride(scriptedModel(defaultFakeScript), [FAKE_MODEL_INFO]);
    const h = await createHarness({ routes: [notificationRoutes] });
    const bad = await h.request(
      "/api/notifications",
      json({ ...body, brokerUrl: "http://x" }, "PUT"),
    );
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("Use an mqtt:// or mqtts:// address.");

    const saved = await (await h.request("/api/notifications", json(body, "PUT"))).json();
    const sourceId = saved.settings.sources[0].id;
    const car = JSON.stringify({
      type: "new",
      after: { id: "t1", camera: "drive", data: { objects: ["car"] } },
    });
    const tried = await h.request("/api/notifications/test", json({ sourceId, payload: car }));
    expect((await tried.json()).action).toBe("dropped");
    const again = await h.request("/api/notifications/test", json({ sourceId, payload: car }));
    expect(again.status).toBe(400);
    expect((await again.json()).error).toMatch(/new review id/);
  });
});
