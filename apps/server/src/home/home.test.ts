import type {
  HomeAutomationResult,
  HomeHistoryResult,
  HomeLogbookResult,
  HomeNotifyResult,
  HomeServiceResult,
  HomeServicesResult,
  HomeSnapshotResult,
  HomeStatesResult,
} from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import type { UIMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAlfredAgent } from "../agent/alfred";
import { makeRequestContext, readContext } from "../agent/context";
import { buildTools } from "../agent/toolsets";
import { chatRoutes } from "../chat/route";
import { setModelOverride } from "../models/registry";
import { createFakeHomeAssistant, type FakeHomeAssistant } from "../testing/fake-home-assistant";
import { defaultFakeScript } from "../testing/fake-script";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { readChunks, toAssistantMessage, userMessage } from "../testing/stream";
import { getUpload } from "../uploads/store";
import "../tools";
import { automationAsks, serviceAsks } from "./approval";
import { setHomeFetch } from "./connection";
import { homeRoutes } from "./routes";
import {
  homeCallServiceTool,
  homeCameraSnapshotTool,
  homeDeleteAutomationTool,
  homeGetAutomationTool,
  homeHistoryTool,
  homeListServicesTool,
  homeLogbookTool,
  homeNotifyTool,
  homeSaveAutomationTool,
  homeStatesTool,
} from "./tools";

const TOKEN = "ha-long-lived-token";
let home: FakeHomeAssistant;

const context = (vision = true) =>
  makeRequestContext({
    threadId: "t",
    modelId: FAKE_MODEL_INFO.id,
    model: { ...FAKE_MODEL_INFO, capabilities: { ...FAKE_MODEL_INFO.capabilities, vision } },
    think: false,
    toolsets: ["home"],
    timezone: "Europe/London",
    now: new Date(),
  });
// biome-ignore lint/suspicious/noExplicitAny: tools are called directly, as Mastra would
const run = <T>(tool: { execute?: any }, input: unknown, ctx = context()) =>
  tool.execute(input, { requestContext: ctx }) as Promise<T>;

beforeEach(() => {
  home = createFakeHomeAssistant({ token: TOKEN });
  setHomeFetch(home.fetch);
  setModelOverride(scriptedModel(defaultFakeScript), [FAKE_MODEL_INFO]);
});

afterEach(() => {
  setHomeFetch(null);
  setModelOverride(null);
});

async function connected(token = TOKEN) {
  const h = await createHarness({
    agents: { alfred: createAlfredAgent() },
    routes: [homeRoutes, chatRoutes],
  });
  const res = await h.request("/api/home", {
    ...json({ url: "http://homeassistant.local:8123/lovelace/0", token }),
    method: "PUT",
  });
  expect(res.status).toBe(200);
  return { h, saved: await res.json() };
}

describe("connecting Home Assistant", () => {
  it("takes the address people paste, seals the token and says what it found", async () => {
    const { h, saved } = await connected();
    expect(saved.home).toMatchObject({ name: "Home", url: "http://homeassistant.local:8123" });
    expect(saved.status).toMatchObject({
      ok: true,
      locationName: "Fernhill",
      version: "2026.12.2",
    });
    expect(saved.status.entities).toBeGreaterThan(10);

    const stored = await h.services.db.execute(
      "SELECT value FROM settings WHERE key = 'home.assistant'",
    );
    const token = JSON.parse(String(stored.rows[0]?.value)).token as string;
    expect(token.startsWith("v1.")).toBe(true);
    expect(token).not.toContain(TOKEN);
    const shown = await (await h.request("/api/home")).text();
    expect(shown).not.toContain(TOKEN);
    expect(shown).not.toContain("v1.");
  });

  it("needs a token, explains a refused one, and keeps the token when only the name changes", async () => {
    const h = await createHarness({ routes: [homeRoutes] });
    const put = (body: unknown) => h.request("/api/home", { ...json(body), method: "PUT" });
    const none = await put({ url: "http://ha.local:8123" });
    expect(none.status).toBe(400);
    expect((await none.json()).error).toMatch(/long-lived access token/);
    expect((await put({ url: "ha.local", token: TOKEN })).status).toBe(400);

    const stale = await (await put({ url: "http://ha.local:8123", token: "stale" })).json();
    expect(stale.status.ok).toBe(false);
    expect(stale.status.error).toMatch(/turned the token down/);

    await put({ url: "http://ha.local:8123", token: TOKEN });
    const wrong = await put({ url: "http://ha.local:8123", token: "typo" });
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error).toMatch(/turned the token down.*kept the connection/);
    expect((await (await h.request("/api/home/test", { method: "POST" })).json()).ok).toBe(true);
    const renamed = await (await put({ url: "http://ha.local:8123", name: "Fernhill" })).json();
    expect(renamed.home.name).toBe("Fernhill");
    expect(renamed.status.ok).toBe(true);

    expect((await h.request("/api/home", { method: "DELETE" })).status).toBe(204);
    expect(await (await h.request("/api/home")).json()).toEqual({ home: null });
  });

  it("explains an address that doesn't answer", async () => {
    const { h } = await connected();
    setHomeFetch(() =>
      Promise.reject(Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } })),
    );
    const status = await (await h.request("/api/home/test", { method: "POST" })).json();
    expect(status.error).toMatch(/couldn't reach Home Assistant at homeassistant.local:8123/);
  });

  it("offers no tools until Home Assistant is connected", async () => {
    await createHarness({ routes: [homeRoutes] });
    const ctx = {
      threadId: "t",
      modelId: "m",
      think: false,
      toolsets: ["home" as const],
      timezone: "UTC",
      now: new Date(),
    };
    const names = Object.keys(await buildTools(ctx));
    expect(names.some((name) => name.startsWith("home_"))).toBe(false);
    const result = await run<HomeStatesResult>(homeStatesTool, {});
    expect(result.error).toMatch(/isn't connected/);
  });
});

describe("what waits for the owner's OK", () => {
  it("lets lights, heating, media, blinds and scripts through", async () => {
    await connected();
    expect(await serviceAsks({ domain: "light", entity_id: "light.kitchen" })).toBe(false);
    expect(await serviceAsks({ domain: "light", data: { area_id: "kitchen" } })).toBe(false);
    expect(await serviceAsks({ domain: "climate", entity_id: ["climate.hallway"] })).toBe(false);
    expect(await serviceAsks({ domain: "script", entity_id: "script.good_night" })).toBe(false);
    expect(await serviceAsks({ domain: "cover", entity_id: "cover.lounge_blinds" })).toBe(false);
  });

  it("asks for locks, the alarm and garage doors, however they're named", async () => {
    await connected();
    expect(await serviceAsks({ domain: "lock", entity_id: "lock.front_door" })).toBe(true);
    expect(await serviceAsks({ domain: "alarm_control_panel" })).toBe(true);
    expect(await serviceAsks({ domain: "homeassistant", entity_id: "lock.front_door" })).toBe(true);
    expect(await serviceAsks({ domain: "cover", entity_id: "cover.garage_door" })).toBe(true);
    expect(await serviceAsks({ domain: "switch", entity_id: "switch.garage_door_relay" })).toBe(
      true,
    );
    // An area, a device or "all" could take in the garage door.
    expect(await serviceAsks({ domain: "cover", data: { area_id: "garage" } })).toBe(true);
    expect(await serviceAsks({ domain: "homeassistant", entity_id: "all" })).toBe(true);
    // Home Assistant marks garage doors with a device class, whatever they're called.
    home.entity("cover.lounge_blinds")!.attributes.device_class = "garage";
    expect(await serviceAsks({ domain: "cover", entity_id: "cover.lounge_blinds" })).toBe(true);
  });

  it("asks before saving an automation that would act on them", async () => {
    await connected();
    const act = (action: string, target: Record<string, unknown>) => [{ action, target }];
    expect(await automationAsks(act("lock.unlock", { entity_id: "lock.front_door" }))).toBe(true);
    expect(await automationAsks(act("cover.open_cover", { entity_id: "cover.garage_door" }))).toBe(
      true,
    );
    expect(await automationAsks(act("cover.open_cover", { area_id: "garage" }))).toBe(true);
    expect(
      await automationAsks(act("cover.close_cover", { entity_id: "cover.lounge_blinds" })),
    ).toBe(false);
    expect(
      await automationAsks(act("switch.turn_on", { entity_id: "switch.coffee_machine" })),
    ).toBe(false);
  });
});

describe("the Home Assistant tools", () => {
  it("shows the house with rooms, and narrows by domain, area, words or id", async () => {
    await connected();
    const all = await run<HomeStatesResult>(homeStatesTool, {});
    const kitchen = all.entities.find((e) => e.id === "light.kitchen");
    expect(kitchen).toMatchObject({ name: "Kitchen Light", area: "Kitchen", state: "on" });
    expect(kitchen?.attributes?.brightness).toBe(80);
    expect(all.entities.some((e) => e.id === "sensor.outdoor_temperature")).toBe(true);
    expect(all.entities.some((e) => e.id.startsWith("automation."))).toBe(false);

    const automations = await run<HomeStatesResult>(homeStatesTool, { domain: "automation" });
    expect(automations.entities.map((e) => e.id)).toEqual([
      "automation.porch_light_at_sunset",
      "automation.heating_schedule",
    ]);
    const lounge = await run<HomeStatesResult>(homeStatesTool, { area: "lounge" });
    expect(lounge.total).toBe(3);
    const found = await run<HomeStatesResult>(homeStatesTool, { search: "front door" });
    expect(found.entities.map((e) => e.id)).toEqual(["lock.front_door", "camera.front_door"]);
    const one = await run<HomeStatesResult>(homeStatesTool, { entity_id: "climate.hallway" });
    expect(one.entities[0]?.attributes?.hvac_modes).toEqual(["off", "heat"]);
  });

  it("calls any service and says how things are afterwards", async () => {
    await connected();
    const on = await run<HomeServiceResult>(homeCallServiceTool, {
      domain: "light",
      service: "turn_on",
      entity_id: "light.lounge_lamp",
      data: { brightness_pct: 40 },
    });
    expect(on.states[0]).toMatchObject({ id: "light.lounge_lamp", state: "on" });
    expect(on.states[0]?.attributes?.brightness).toBe(40);
    expect(home.calls.at(-1)?.data).toEqual({ brightness_pct: 40, entity_id: "light.lounge_lamp" });

    const night = await run<HomeServiceResult>(homeCallServiceTool, {
      domain: "script",
      service: "good_night",
    });
    expect(night.states.map((s) => s.id)).toContain("lock.front_door");
    expect(home.entity("light.kitchen")?.state).toBe("off");

    const wrong = await run<HomeServiceResult>(homeCallServiceTool, {
      domain: "light",
      service: "explode",
    });
    expect(wrong.error).toBe("Home Assistant said: Service light.explode not found.");
    const odd = await run<HomeServiceResult>(homeCallServiceTool, {
      domain: "../config",
      service: "x",
    });
    expect(odd.error).toMatch(/isn't a service name/);
  });

  it("never says that a device it can't reach did something", async () => {
    await connected();
    home.entity("light.lounge_lamp")!.state = "unavailable";
    const call = (entity_id: string[]) =>
      run<HomeServiceResult>(homeCallServiceTool, {
        domain: "light",
        service: "turn_off",
        entity_id,
      });
    const lamp = await call(["light.lounge_lamp"]);
    expect(lamp.error).toMatch(/^Home Assistant can't reach .*, so nothing changed there\. Check/);
    const both = await call(["light.lounge_lamp", "light.kitchen"]);
    expect(both.error).toContain("The rest is done.");
  });

  it("lists services, with fields for one domain", async () => {
    await connected();
    const all = await run<HomeServicesResult>(homeListServicesTool, {});
    expect(all.domains.map((d) => d.domain)).toContain("lock");
    const climate = await run<HomeServicesResult>(homeListServicesTool, { domain: "climate" });
    const set = climate.domains[0]?.services.find((s) => s.name === "set_temperature");
    expect(set?.fields).toEqual({ temperature: "Target temperature" });
  });

  it("reads history and the logbook", async () => {
    await connected();
    const history = await run<HomeHistoryResult>(homeHistoryTool, {
      entity_id: "sensor.outdoor_temperature",
    });
    expect(history.series[0]).toMatchObject({
      id: "sensor.outdoor_temperature",
      name: "Outdoor Temperature",
      unit: "°C",
    });
    expect(history.series[0]?.points).toHaveLength(24);

    const log = await run<HomeLogbookResult>(homeLogbookTool, {});
    expect(log.entries[0]).toMatchObject({ name: "Alex", message: "arrived home" });
    const door = await run<HomeLogbookResult>(homeLogbookTool, { entity_id: "lock.front_door" });
    expect(door.entries.map((e) => e.message)).toEqual(["was locked", "was unlocked"]);
  });

  it("reads, makes, changes and deletes automations", async () => {
    await connected();
    const porch = await run<HomeAutomationResult>(homeGetAutomationTool, {
      entity_id: "automation.porch_light_at_sunset",
    });
    expect(porch).toMatchObject({ id: "1700000000001", alias: "Porch light at sunset" });
    expect(porch.config?.triggers).toEqual([{ trigger: "sun", event: "sunset" }]);
    const yaml = await run<HomeAutomationResult>(homeGetAutomationTool, {
      entity_id: "automation.heating_schedule",
    });
    expect(yaml.error).toMatch(/written in YAML/);

    const made = await run<HomeAutomationResult>(homeSaveAutomationTool, {
      alias: "Coffee at seven",
      triggers: [{ trigger: "time", at: "07:00:00" }],
      actions: [{ action: "switch.turn_on", target: { entity_id: "switch.coffee_machine" } }],
    });
    expect(made.saved).toBe(true);
    expect(home.entity("automation.coffee_at_seven")?.attributes.id).toBe(made.id);

    const changed = await run<HomeAutomationResult>(homeSaveAutomationTool, {
      entity_id: "automation.coffee_at_seven",
      alias: "Coffee at half seven",
      triggers: [{ trigger: "time", at: "07:30:00" }],
      actions: [{ action: "switch.turn_on", target: { entity_id: "switch.coffee_machine" } }],
    });
    expect(changed.id).toBe(made.id);
    expect(home.automations[made.id!]?.alias).toBe("Coffee at half seven");

    const gone = await run<HomeAutomationResult>(homeDeleteAutomationTool, {
      entity_id: "automation.coffee_at_seven",
    });
    expect(gone.deleted).toBe(true);
    expect(home.automations[made.id!]).toBeUndefined();
  });

  it("makes no automation of something for now, nor with an action that doesn't exist", async () => {
    await connected();
    const backup = {
      alias: "Daily backup",
      triggers: [{ trigger: "time", at: "09:34:00" }],
      actions: [{ action: "system_backup.run_backup" }],
    };
    const save = (said: string, input: object = backup) => {
      const ctx = makeRequestContext({ ...readContext(context()), said });
      return run<HomeAutomationResult>(homeSaveAutomationTool, input, ctx);
    };
    const before = Object.keys(home.automations).length;
    expect((await save("back up the homeassistant vm now")).error).toMatch(
      /^They want this done once/,
    );
    expect((await save("back it up every night")).error).toMatch(
      /^Home Assistant has no action called system_backup\.run_backup\./,
    );
    expect(Object.keys(home.automations)).toHaveLength(before);
    const lights = { ...backup, actions: [{ action: "light.turn_off" }] };
    expect((await save("now turn the lights off every night", lights)).saved).toBe(true);
  });

  it("saves a camera snapshot for the chat, and says what a vision model saw", async () => {
    const { h } = await connected();
    const shot = await run<HomeSnapshotResult>(homeCameraSnapshotTool, {
      entity_id: "camera.front_door",
    });
    expect(shot).toMatchObject({ entityId: "camera.front_door", name: "Front Door Camera" });
    expect(shot.seen).toBe("A parcel is on the doorstep, and nobody is at the door.");
    const upload = await getUpload(h.services.db, shot.uploadId!);
    expect(upload).toMatchObject({ kind: "image", name: "Front Door Camera.jpg" });

    const blind = await run<HomeSnapshotResult>(
      homeCameraSnapshotTool,
      { entity_id: "camera.front_door" },
      context(false),
    );
    expect(blind.uploadId).toBeDefined();
    expect(blind.seen).toBeUndefined();
    const missing = await run<HomeSnapshotResult>(homeCameraSnapshotTool, {
      entity_id: "camera.garden",
    });
    expect(missing.error).toBe("Home Assistant said: Entity not found.");
  });

  it("notifies the only phone, or Home Assistant itself", async () => {
    await connected();
    const phone = await run<HomeNotifyResult>(homeNotifyTool, { message: "Washing done" });
    expect(phone.target).toBe("mobile_app_alex_phone");
    const panel = await run<HomeNotifyResult>(homeNotifyTool, {
      message: "Filter needs changing",
      title: "Heating",
      target: "home_assistant",
    });
    expect(panel.target).toBe("home_assistant");
    expect(home.notifications).toEqual([
      { service: "mobile_app_alex_phone", message: "Washing done" },
      { service: "persistent_notification", message: "Filter needs changing", title: "Heating" },
    ]);
  });
});

type ToolPart = { type: string; state: string; approval?: Record<string, unknown> };

const chat = (messages: UIMessage[]) =>
  json({
    id: "thread-home",
    messages,
    modelId: FAKE_MODEL_INFO.id,
    timezone: "Europe/London",
    toolsets: ["home"],
  });

describe("Home Assistant in a chat", () => {
  it("switches a lamp straight away", async () => {
    const { h } = await connected();
    const chunks = await readChunks(
      await h.request("/api/chat", chat([userMessage("turn on the lounge lamp")])),
    );
    expect(chunks.some((c) => c.type === "tool-approval-request")).toBe(false);
    expect(home.entity("light.lounge_lamp")?.state).toBe("on");
    const message = await toAssistantMessage(chunks);
    expect(message.parts.some((p) => p.type === `tool-${TOOL.homeCallService}`)).toBe(true);
  });

  it("asks before unlocking the front door, and unlocks only once approved", async () => {
    const { h } = await connected();
    const user = userMessage("unlock the front door");
    const first = await readChunks(await h.request("/api/chat", chat([user])));
    expect(first.some((c) => c.type === "tool-approval-request")).toBe(true);
    expect(home.entity("lock.front_door")?.state).toBe("locked");

    const assistant = await toAssistantMessage(first);
    const approved: UIMessage = {
      ...assistant,
      parts: assistant.parts.map((p) => {
        const part = p as unknown as ToolPart;
        return part.state === "approval-requested"
          ? { ...part, state: "approval-responded", approval: { ...part.approval, approved: true } }
          : p;
      }) as UIMessage["parts"],
    };
    await readChunks(await h.request("/api/chat", chat([user, approved])));
    expect(home.entity("lock.front_door")?.state).toBe("unlocked");
    expect(home.calls.filter((c) => c.service === "unlock")).toHaveLength(1);
  });
});
