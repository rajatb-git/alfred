import type { NotificationSource } from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { saveHome, setHomeFetch } from "../home/connection";
import { setModelOverride } from "../models/registry";
import { addSubscription, removeSubscription, setPushSend } from "../push/push";
import { createFakeHomeAssistant } from "../testing/fake-home-assistant";
import { defaultFakeScript } from "../testing/fake-script";
import { createHarness } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { handleMessage } from "./handle";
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
      after: { id, camera: "front_door", severity: "alert", data: { objects, zones: ["porch"] } },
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

  it("says why when nothing could be sent", async () => {
    const { db } = await setup(
      [{ topic: "portfolio/#", kind: "plain", homeAssistant: true }],
      false,
    );
    await removeSubscription(db, "https://push.example.com/1");
    const entry = await handleMessage(db, "portfolio/pnl", "Down 3% today");
    expect(entry?.action).toBe("not-sent");
    expect(entry?.reason).toMatch(/^Not sent: No device .* Home Assistant isn't connected\.$/);
  });

  it("ignores a topic no source listens to", async () => {
    const { db } = await setup([{}]);
    expect(await handleMessage(db, "something/else", "hello")).toBeNull();
    expect(await listLog(db)).toHaveLength(0);
  });
});
