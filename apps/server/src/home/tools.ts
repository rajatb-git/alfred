import type {
  HabitsResult,
  HomeAutomationResult,
  HomeEntityView,
  HomeHistoryResult,
  HomeLogbookResult,
  HomeNotifyResult,
  HomeServiceResult,
  HomeServicesResult,
  HomeSnapshotResult,
  HomeStatesResult,
} from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { generateText } from "ai";
import { z } from "zod";
import { readContext } from "../agent/context";
import { registerToolset } from "../agent/toolsets";
import { createChatModel } from "../models/registry";
import { services } from "../services";
import { prepareImage } from "../uploads/image";
import { saveUpload } from "../uploads/store";
import { automationAsks, idsIn, serviceAsks } from "./approval";
import { callHome, getHome, HomeError, type SavedHome } from "./connection";
import { checkHabits, habitsState } from "./habits";

/** A state as Home Assistant's REST API sends it. */
type HaState = {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  last_changed?: string;
};

type HaServiceDomain = {
  domain: string;
  services: Record<
    string,
    { description?: string; fields?: Record<string, { name?: string; description?: string }> }
  >;
};

/** Most entities a list sends, so a big house doesn't drown the model. */
const MAX_ENTITIES = 150;
/** Most points a history line keeps. */
const MAX_POINTS = 120;

/** What the house overview shows when nothing narrower is asked for. */
const OVERVIEW_DOMAINS = new Set([
  "light",
  "switch",
  "fan",
  "cover",
  "lock",
  "climate",
  "media_player",
  "alarm_control_panel",
  "vacuum",
  "person",
  "water_heater",
  "humidifier",
  "valve",
]);
const OVERVIEW_SENSORS = new Set(["temperature", "humidity", "door", "window", "garage_door"]);

/** What Home Assistant's on and off mean for a sensor: a door that's "off" is closed. */
const SENSOR_WORDS: Record<string, [on: string, off: string]> = {
  door: ["open", "closed"],
  garage_door: ["open", "closed"],
  window: ["open", "closed"],
  opening: ["open", "closed"],
  lock: ["unlocked", "locked"],
  motion: ["motion", "no motion"],
  occupancy: ["someone there", "nobody there"],
  presence: ["home", "away"],
  moisture: ["wet", "dry"],
  smoke: ["smoke detected", "no smoke"],
  gas: ["gas detected", "no gas"],
  carbon_monoxide: ["carbon monoxide detected", "no carbon monoxide"],
  problem: ["there's a problem", "fine"],
  battery: ["low", "fine"],
  connectivity: ["connected", "disconnected"],
  plug: ["plugged in", "unplugged"],
};
function stateWord(id: string, state: string, deviceClass: unknown): string {
  const words = id.startsWith("binary_sensor.") && SENSOR_WORDS[String(deviceClass)];
  if (!words) return state;
  return state === "on" ? words[0] : state === "off" ? words[1] : state;
}

/** Attributes worth showing in a list; one entity asked for by id gets all of them. */
const SHOWN_ATTRIBUTES = [
  "device_class",
  "current_temperature",
  "temperature",
  "hvac_action",
  "media_title",
  "media_artist",
  "current_position",
  "battery_level",
  "last_triggered",
];

const ENTITY_ID = /^[a-z0-9_]+\.[a-z0-9_]+$/;
const NAME = /^[a-z0-9_]+$/;

/** Each entity's area, by asking Home Assistant to fill in a template. */
const AREA_TEMPLATE =
  "{% for s in states %}{{ s.entity_id }}={{ area_name(s.entity_id) or '' }}\n{% endfor %}";

const domainOf = (id: string) => id.split(".")[0] ?? "";
const problem = (error: unknown) => (error instanceof Error ? error.message : String(error));
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const entityIdField = z
  .union([z.string(), z.array(z.string())])
  .describe("One entity id such as light.kitchen, or a list of them");

async function connectedHome(): Promise<SavedHome> {
  const home = await getHome(services().db);
  if (!home) {
    throw new HomeError(
      "Home Assistant isn't connected. Connect it in Settings, under Connections.",
    );
  }
  return home;
}

async function getJson<T>(home: SavedHome, path: string, signal?: AbortSignal): Promise<T> {
  return (await (await callHome(home, path, { signal })).json()) as T;
}

/** An entity id, checked before it goes into an address. */
function checkedId(id: string): string {
  const clean = id.trim().toLowerCase();
  if (!ENTITY_ID.test(clean)) throw new HomeError(`"${id}" isn't an entity id like light.kitchen.`);
  return clean;
}

/** Areas the owner set up in Home Assistant. Without an administrator's token there are none. */
async function areasOf(home: SavedHome, signal?: AbortSignal): Promise<Map<string, string>> {
  try {
    const response = await callHome(home, "/api/template", {
      method: "POST",
      body: { template: AREA_TEMPLATE },
      signal,
    });
    const areas = new Map<string, string>();
    for (const line of (await response.text()).split("\n")) {
      const [id, area] = line.split("=");
      if (id?.trim() && area?.trim()) areas.set(id.trim(), area.trim());
    }
    return areas;
  } catch {
    return new Map();
  }
}

function entityView(state: HaState, area?: string, everything = false): HomeEntityView {
  const raw = state.attributes;
  const attributes: Record<string, unknown> = {};
  if (everything) {
    Object.assign(attributes, raw);
    delete attributes.friendly_name;
    delete attributes.unit_of_measurement;
  } else {
    for (const key of SHOWN_ATTRIBUTES) {
      if (raw[key] !== undefined && raw[key] !== null) attributes[key] = raw[key];
    }
    // Home Assistant's brightness runs 0 to 255; people think in percent.
    if (typeof raw.brightness === "number")
      attributes.brightness = Math.round(raw.brightness / 2.55);
  }
  return {
    id: state.entity_id,
    name: typeof raw.friendly_name === "string" ? raw.friendly_name : state.entity_id,
    state: stateWord(state.entity_id, state.state, raw.device_class),
    ...(area ? { area } : {}),
    ...(typeof raw.unit_of_measurement === "string" ? { unit: raw.unit_of_measurement } : {}),
    ...(Object.keys(attributes).length ? { attributes } : {}),
  };
}

function inOverview(state: HaState): boolean {
  const domain = domainOf(state.entity_id);
  if (OVERVIEW_DOMAINS.has(domain)) return true;
  const deviceClass = String(state.attributes.device_class ?? "");
  return (domain === "sensor" || domain === "binary_sensor") && OVERVIEW_SENSORS.has(deviceClass);
}

/** An automation's configuration id, which only automations made in the UI have. */
async function automationId(home: SavedHome, entityId: string, signal?: AbortSignal) {
  const state = await getJson<HaState>(home, `/api/states/${checkedId(entityId)}`, signal);
  const id = state.attributes.id;
  if (typeof id !== "string" && typeof id !== "number") {
    throw new HomeError(
      `${state.attributes.friendly_name ?? entityId} is written in YAML, so Alfred can't read or change it. Change it in Home Assistant instead.`,
    );
  }
  return String(id);
}

export const homeStatesTool = createTool({
  id: TOOL.homeStates,
  description:
    "See the house: entities with their state, area and main attributes. With no filter it gives an overview of lights, switches, climate, locks, covers, media and door and temperature sensors. Filter by domain (such as automation, sensor or camera), area, search words, or entity ids; one entity by id comes with all its attributes.",
  inputSchema: z.object({
    domain: z.string().optional().describe("Only this domain, such as light or automation"),
    area: z.string().optional().describe("Only this area, such as Kitchen"),
    search: z.string().optional().describe("Words to find in the name, id or area"),
    entity_id: entityIdField.optional(),
  }),
  execute: async (input, { abortSignal }): Promise<HomeStatesResult> => {
    try {
      const home = await connectedHome();
      const [states, areas] = await Promise.all([
        getJson<HaState[]>(home, "/api/states", abortSignal),
        areasOf(home, abortSignal),
      ]);
      const ids = idsIn(input.entity_id);
      const domain = input.domain?.trim().toLowerCase();
      const area = input.area?.trim().toLowerCase();
      const words = input.search?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
      const matching = (domain?: string) => (state: HaState) => {
        if (ids.length) return ids.includes(state.entity_id);
        if (domain && domainOf(state.entity_id) !== domain) return false;
        if (area && areas.get(state.entity_id)?.toLowerCase() !== area) return false;
        const text =
          `${state.entity_id} ${state.attributes.friendly_name ?? ""} ${areas.get(state.entity_id) ?? ""}`.toLowerCase();
        if (!words.every((word) => text.includes(word))) return false;
        return domain || area || words.length ? true : inOverview(state);
      };
      let found = states.filter(matching(domain));
      // "Back door" isn't among the locks, but it's there as a sensor.
      if (!found.length && domain && words.length) found = states.filter(matching());
      const everything = ids.length === 1;
      return {
        entities: found
          .slice(0, MAX_ENTITIES)
          .map((state) => entityView(state, areas.get(state.entity_id), everything)),
        total: found.length,
      };
    } catch (error) {
      return { entities: [], total: 0, error: problem(error) };
    }
  },
});

export const homeCallServiceTool = createTool({
  id: TOOL.homeCallService,
  description:
    "Call any Home Assistant service: light.turn_on, climate.set_temperature, media_player.volume_set, script.turn_on, automation.trigger and the rest. Put the service's fields in data, such as { brightness_pct: 40 } or { temperature: 21 }; area_id or device_id can go in data too. Locks, the alarm and garage doors wait for the owner's OK; everything else happens straight away.",
  inputSchema: z.object({
    domain: z.string().describe("The service's domain, such as light"),
    service: z.string().describe("The service, such as turn_on"),
    entity_id: entityIdField.optional(),
    data: z.record(z.string(), z.unknown()).optional().describe("The service's other fields"),
    return_response: z
      .boolean()
      .optional()
      .describe("For services that answer with data, such as weather.get_forecasts"),
  }),
  requireApproval: (input) => serviceAsks(input),
  execute: async (input, { abortSignal }): Promise<HomeServiceResult> => {
    try {
      const home = await connectedHome();
      const domain = input.domain.trim().toLowerCase();
      const service = input.service.trim().toLowerCase().replace(`${domain}.`, "");
      if (!NAME.test(domain) || !NAME.test(service)) {
        return { states: [], error: `${input.domain}.${input.service} isn't a service name.` };
      }
      const ids = idsIn(input.entity_id);
      const body = {
        ...input.data,
        ...(ids.length ? { entity_id: ids.length === 1 ? ids[0] : ids } : {}),
      };
      const path = `/api/services/${domain}/${service}${input.return_response ? "?return_response" : ""}`;
      const response = await callHome(home, path, { method: "POST", body, signal: abortSignal });
      const answer = (await response.json()) as
        | HaState[]
        | { changed_states?: HaState[]; service_response?: unknown };
      const changed = Array.isArray(answer) ? answer : (answer.changed_states ?? []);
      // The entities it named, as they are now; Home Assistant's list of changes can hold others.
      const named = ids.filter((id) => ENTITY_ID.test(id)).slice(0, 10);
      const states = named.length
        ? await Promise.all(named.map((id) => getJson<HaState>(home, `/api/states/${id}`)))
        : changed.slice(0, 20);
      // Home Assistant skips these without a word, other than to reload one.
      const isReload = domain === "homeassistant" && !/^(turn_|toggle)/.test(service);
      const gone = isReload ? [] : states.filter(({ state }) => state === "unavailable");
      const names = gone.map((state) => entityView(state).name).join(" and ");
      const rest = gone.length < states.length ? " The rest is done." : "";
      return {
        states: states.map((state) => entityView(state)),
        ...(Array.isArray(answer) ? {} : { response: answer.service_response }),
        ...(gone.length && {
          error: `Home Assistant can't reach ${names}, so nothing changed there.${rest} Check the power, the battery or the connection.`,
        }),
      };
    } catch (error) {
      return { states: [], error: problem(error) };
    }
  },
});

export const homeListServicesTool = createTool({
  id: TOOL.homeListServices,
  description:
    "List Home Assistant's services. With a domain, each service comes with what it does and its fields; without one, just the names in every domain.",
  inputSchema: z.object({
    domain: z.string().optional().describe("Such as light, climate or notify"),
  }),
  execute: async ({ domain }, { abortSignal }): Promise<HomeServicesResult> => {
    try {
      const home = await connectedHome();
      const all = await getJson<HaServiceDomain[]>(home, "/api/services", abortSignal);
      if (!domain) {
        return {
          domains: all.map((d) => ({
            domain: d.domain,
            services: Object.keys(d.services).map((name) => ({ name })),
          })),
        };
      }
      const found = all.find((d) => d.domain === domain.trim().toLowerCase());
      if (!found) return { domains: [], error: `Home Assistant has no ${domain} services.` };
      const services = Object.entries(found.services).map(([name, info]) => {
        const fields: Record<string, string> = {};
        for (const [field, about] of Object.entries(info.fields ?? {})) {
          fields[field] = (about.description ?? about.name ?? "").slice(0, 160);
        }
        return { name, ...(info.description ? { description: info.description } : {}), fields };
      });
      return { domains: [{ domain: found.domain, services }] };
    } catch (error) {
      return { domains: [], error: problem(error) };
    }
  },
});

export const homeHistoryTool = createTool({
  id: TOOL.homeHistory,
  description:
    "How entities' states changed over the last hours: a temperature through the day, when a door opened, when a light was on.",
  inputSchema: z.object({
    entity_id: entityIdField,
    hours: z.number().min(1).max(240).optional().describe("How far back; 24 when left out"),
  }),
  execute: async (input, { abortSignal }): Promise<HomeHistoryResult> => {
    try {
      const home = await connectedHome();
      const ids = idsIn(input.entity_id).map(checkedId);
      const query = new URLSearchParams({
        filter_entity_id: ids.join(","),
        end_time: new Date().toISOString(),
      });
      // minimal_response sends names and units only with each entity's first state.
      const path = `/api/history/period/${hoursAgo(input.hours ?? 24)}?${query}&minimal_response`;
      const runs = await getJson<HaState[][]>(home, path, abortSignal);
      const series = runs.map((run) => {
        const first = run[0];
        const step = Math.ceil(run.length / MAX_POINTS);
        const points = run
          .filter((_, i) => i % step === 0 || i === run.length - 1)
          .map((p) => ({
            at: p.last_changed ?? "",
            state: stateWord(first?.entity_id ?? "", p.state, first?.attributes?.device_class),
          }));
        const unit = first?.attributes?.unit_of_measurement;
        return {
          id: first?.entity_id ?? "",
          name: String(first?.attributes?.friendly_name ?? first?.entity_id ?? ""),
          ...(typeof unit === "string" ? { unit } : {}),
          points,
        };
      });
      return { series };
    } catch (error) {
      return { series: [], error: problem(error) };
    }
  },
});

export const homeLogbookTool = createTool({
  id: TOOL.homeLogbook,
  description:
    "What happened at home recently, newest first: doors, lights, automations that ran, who came and went. Give an entity id for just that one.",
  inputSchema: z.object({
    entity_id: z.string().optional().describe("Just this entity, such as lock.front_door"),
    hours: z.number().min(1).max(240).optional().describe("How far back; 24 when left out"),
  }),
  execute: async (input, { abortSignal }): Promise<HomeLogbookResult> => {
    try {
      const home = await connectedHome();
      const query = new URLSearchParams({ end_time: new Date().toISOString() });
      if (input.entity_id) query.set("entity", checkedId(input.entity_id));
      const path = `/api/logbook/${hoursAgo(input.hours ?? 24)}?${query}`;
      const states = await getJson<HaState[]>(home, "/api/states", abortSignal);
      const classes = new Map(states.map((s) => [s.entity_id, s.attributes.device_class]));
      const raw = await getJson<
        {
          when: string | number;
          name?: string;
          message?: string;
          state?: string;
          entity_id?: string;
        }[]
      >(home, path, abortSignal);
      const entries = raw
        .reverse()
        .slice(0, 60)
        .map((entry) => ({
          at:
            typeof entry.when === "number" ? new Date(entry.when * 1000).toISOString() : entry.when,
          name: entry.name ?? entry.entity_id ?? "Home Assistant",
          message:
            entry.message ??
            (entry.state
              ? `changed to ${stateWord(entry.entity_id ?? "", entry.state, classes.get(entry.entity_id ?? ""))}`
              : ""),
          ...(entry.entity_id ? { id: entry.entity_id } : {}),
        }));
      return { entries };
    } catch (error) {
      return { entries: [], error: problem(error) };
    }
  },
});

export const homeGetAutomationTool = createTool({
  id: TOOL.homeGetAutomation,
  description:
    "Read an automation's triggers, conditions and actions, to explain it or before changing it. List automations with home_states and domain automation.",
  inputSchema: z.object({
    entity_id: z.string().describe("The automation, such as automation.porch_light_at_sunset"),
  }),
  execute: async ({ entity_id }, { abortSignal }): Promise<HomeAutomationResult> => {
    try {
      const home = await connectedHome();
      const id = await automationId(home, entity_id, abortSignal);
      const config = await getJson<Record<string, unknown>>(
        home,
        `/api/config/automation/config/${encodeURIComponent(id)}`,
        abortSignal,
      );
      return { id, alias: String(config.alias ?? entity_id), config };
    } catch (error) {
      return { error: problem(error) };
    }
  },
});

const step = z.record(z.string(), z.unknown());

/** What makes a request one for an automation, rather than for now. */
const COMES_ROUND =
  /\b(automat\w*|every|each|when(ever)?|if|always|daily|nightly|weekly|routine|schedule|sun(set|rise)|at (\d|noon|midnight)|in the (morning|evening)|at night)\b/i;

/** The services an automation calls that Home Assistant doesn't have. */
async function madeUp(home: SavedHome, actions: unknown, signal?: AbortSignal): Promise<string[]> {
  const named = [
    ...JSON.stringify(actions).matchAll(/"(?:action|service)":"([a-z0-9_]+)\.([a-z0-9_]+)"/g),
  ];
  const known = await getJson<{ domain: string; services: Record<string, unknown> }[]>(
    home,
    "/api/services",
    signal,
  );
  return named
    .filter(
      ([, domain, service]) =>
        !known.some((one) => one.domain === domain && service! in one.services),
    )
    .map(([, domain, service]) => `${domain}.${service}`);
}

export const homeSaveAutomationTool = createTool({
  id: TOOL.homeSaveAutomation,
  description:
    'Make a new automation, or replace one by giving its entity_id. Write it as Home Assistant does, for example triggers: [{ "trigger": "time", "at": "07:00:00" }], actions: [{ "action": "light.turn_on", "target": { "entity_id": "light.kitchen" } }]. One whose actions touch a lock, the alarm or a garage door waits for the owner\'s OK.',
  inputSchema: z.object({
    entity_id: z.string().optional().describe("The automation to replace; leave out for a new one"),
    alias: z.string().min(1).describe("Its name"),
    description: z.string().optional(),
    triggers: z.array(step).min(1),
    conditions: z.array(step).optional(),
    actions: z.array(step).min(1),
    mode: z.enum(["single", "restart", "queued", "parallel"]).optional(),
  }),
  requireApproval: (input) => automationAsks(input.actions),
  execute: async (input, { abortSignal, requestContext }): Promise<HomeAutomationResult> => {
    const { said = "" } = requestContext ? readContext(requestContext) : {};
    if (!input.entity_id && /\bnow\b/i.test(said) && !COMES_ROUND.test(said)) {
      return {
        alias: input.alias,
        error:
          "They want this done once, now, and an automation comes round again.\nDo it with home_call_service, or proxmox_backup for a machine, or say that you can't.",
      };
    }
    try {
      const home = await connectedHome();
      const unknown = await madeUp(home, input.actions, abortSignal);
      if (unknown.length) {
        return {
          alias: input.alias,
          error: `Home Assistant has no action called ${unknown.join(" or ")}.\nFind the right one with home_list_services.`,
        };
      }
      // Home Assistant's own editor names new automations by the time they were made.
      const id = input.entity_id
        ? await automationId(home, input.entity_id, abortSignal)
        : String(Date.now());
      const config = {
        alias: input.alias,
        description: input.description ?? "",
        triggers: input.triggers,
        conditions: input.conditions ?? [],
        actions: input.actions,
        mode: input.mode ?? "single",
      };
      await callHome(home, `/api/config/automation/config/${encodeURIComponent(id)}`, {
        method: "POST",
        body: config,
        signal: abortSignal,
      });
      return { id, alias: input.alias, config, saved: true };
    } catch (error) {
      return { alias: input.alias, error: problem(error) };
    }
  },
});

export const homeDeleteAutomationTool = createTool({
  id: TOOL.homeDeleteAutomation,
  description: "Delete an automation from Home Assistant.",
  inputSchema: z.object({
    entity_id: z.string().describe("The automation, such as automation.porch_light_at_sunset"),
  }),
  execute: async ({ entity_id }, { abortSignal }): Promise<HomeAutomationResult> => {
    try {
      const home = await connectedHome();
      const id = await automationId(home, entity_id, abortSignal);
      await callHome(home, `/api/config/automation/config/${encodeURIComponent(id)}`, {
        method: "DELETE",
        signal: abortSignal,
      });
      return { id, alias: entity_id, deleted: true };
    } catch (error) {
      return { error: problem(error) };
    }
  },
});

export const homeCameraSnapshotTool = createTool({
  id: TOOL.homeCameraSnapshot,
  description:
    "Take a snapshot from a camera and show it to the owner in the chat. When the model can see pictures, the result says what's in it; ask a question to have it looked at for something.",
  inputSchema: z.object({
    entity_id: z.string().describe("The camera, such as camera.front_door"),
    question: z.string().optional().describe("What to look for, such as is there a parcel?"),
  }),
  execute: async (input, { abortSignal, requestContext }): Promise<HomeSnapshotResult> => {
    const entityId = input.entity_id.trim().toLowerCase();
    try {
      const home = await connectedHome();
      const state = await getJson<HaState>(home, `/api/states/${checkedId(entityId)}`, abortSignal);
      const name = String(state.attributes.friendly_name ?? entityId);
      const response = await callHome(home, `/api/camera_proxy/${entityId}`, {
        signal: abortSignal,
      });
      const picture = await prepareImage(Buffer.from(await response.arrayBuffer()));
      const { db, config } = services();
      const extension = picture.mime === "image/png" ? "png" : "jpg";
      const upload = await saveUpload(db, config.dataDir, {
        name: `${name}.${extension}`,
        mime: picture.mime,
        data: picture.data,
      });

      let seen: string | undefined;
      const ctx = readContext(requestContext);
      if (ctx.model?.capabilities.vision) {
        const ask = input.question
          ? `This is a snapshot from the camera "${name}". ${input.question}`
          : `This is a snapshot from the camera "${name}". In two or three sentences, say who or what is there and anything unusual.`;
        try {
          const { text } = await generateText({
            model: createChatModel(ctx.modelId),
            messages: [
              {
                role: "user",
                content: [
                  { type: "text", text: ask },
                  // Only as text: Ollama's provider fails on a Buffer.
                  { type: "file", data: picture.data.toString("base64"), mediaType: picture.mime },
                ],
              },
            ],
            maxOutputTokens: 300,
            abortSignal,
            providerOptions: { ollama: { think: false } },
          });
          seen = text.trim() || undefined;
        } catch (error) {
          // The owner still sees the snapshot in the chat.
          console.error("[alfred] couldn't look at the camera's snapshot:", error);
        }
      }
      return { entityId, name, uploadId: upload.id, ...(seen ? { seen } : {}) };
    } catch (error) {
      return { entityId, name: entityId, error: problem(error) };
    }
  },
});

/**
 * Sends a notification through Home Assistant: to a phone with its app, another notify service,
 * or its own notifications (target home_assistant). With no target, the only phone. A Home
 * Assistant path in `image` shows as the notification's picture, and a tap opens `url`.
 */
export async function sendToPhone(
  home: SavedHome,
  note: { title?: string; message: string; image?: string; url?: string },
  wanted?: string,
  signal?: AbortSignal,
): Promise<HomeNotifyResult> {
  const data = {
    ...(note.image ? { image: note.image } : {}),
    // What a tap opens: Android's app reads the first, the iPhone's the second.
    ...(note.url ? { clickAction: note.url, url: note.url } : {}),
  };
  const body = {
    message: note.message,
    ...(note.title ? { title: note.title } : {}),
    ...(Object.keys(data).length ? { data } : {}),
  };
  let target = wanted
    ?.trim()
    .toLowerCase()
    .replace(/^notify\./, "");
  if (target === "home_assistant" || target === "persistent_notification") {
    await callHome(home, "/api/services/persistent_notification/create", {
      method: "POST",
      body: { message: note.message, ...(note.title ? { title: note.title } : {}) },
      signal,
    });
    return { target: "home_assistant" };
  }
  if (!target) {
    const all = await getJson<HaServiceDomain[]>(home, "/api/services", signal);
    const notify = Object.keys(all.find((d) => d.domain === "notify")?.services ?? {});
    const phones = notify.filter((name) => name.startsWith("mobile_app_"));
    target = phones.length === 1 ? phones[0] : notify.includes("notify") ? "notify" : undefined;
    if (!target) {
      return {
        error: notify.length
          ? `Say which to use: ${notify.join(", ")}, or home_assistant.`
          : "Home Assistant has nothing to send notifications to a phone with. Add the Home Assistant app on a phone, or use target home_assistant.",
      };
    }
  }
  if (!NAME.test(target)) return { error: `${wanted} isn't a notify service.` };
  await callHome(home, `/api/services/notify/${target}`, { method: "POST", body, signal });
  return { target };
}

export const homeNotifyTool = createTool({
  id: TOOL.homeNotify,
  description:
    "Send a notification: to a phone with the Home Assistant app, to another notify service, or to Home Assistant's own notifications with target home_assistant. Leave target out to use the only phone.",
  inputSchema: z.object({
    message: z.string().min(1),
    title: z.string().optional(),
    target: z
      .string()
      .optional()
      .describe("A notify service such as mobile_app_alex_phone, or home_assistant"),
  }),
  execute: async (input, { abortSignal }): Promise<HomeNotifyResult> => {
    try {
      const home = await connectedHome();
      return await sendToPhone(home, input, input.target, abortSignal);
    } catch (error) {
      return { error: problem(error) };
    }
  },
});

export const homeHabitsTool = createTool({
  id: TOOL.homeHabits,
  description:
    "What the owner does at home at about the same time most days, and could have automated: lights, switches, fans, blinds and locks.",
  inputSchema: z.object({}),
  execute: async (): Promise<HabitsResult> => {
    const { db } = services();
    await checkHabits(db);
    const { enabled, habits, error } = await habitsState(db);
    if (!enabled) return { error: "Looking for habits is off in Settings, Home habits." };
    if (error) return { error };
    return habits.length ? { habits } : { habits, note: "No new habits stand out yet." };
  },
});

registerToolset({
  id: "home",
  summary:
    "the owner's house: lights, heating, locks, cameras, sensors, what happened, automations, and notifications to their phone. Not for VMs, containers, error codes or guarantees",
  describe: async () => {
    const home = await getHome(services().db);
    if (!home) return null;
    return `home_*: the owner's Home Assistant, "${home.name}". Look with home_states before acting, to find entity ids; home_call_service calls any service, and home_list_services gives a domain's services and fields. home_history and home_logbook say what happened, home_get_automation, home_save_automation and home_delete_automation manage automations, home_camera_snapshot shows a camera, home_notify sends a notification, and home_habits finds what they do most days that home_save_automation could do for them, once they say yes. Locks, the alarm and garage doors wait for the owner's OK; everything else happens straight away.`;
  },
  tools: async () => {
    if (!(await getHome(services().db))) return {};
    return {
      [TOOL.homeStates]: homeStatesTool,
      [TOOL.homeCallService]: homeCallServiceTool,
      [TOOL.homeListServices]: homeListServicesTool,
      [TOOL.homeHistory]: homeHistoryTool,
      [TOOL.homeLogbook]: homeLogbookTool,
      [TOOL.homeGetAutomation]: homeGetAutomationTool,
      [TOOL.homeSaveAutomation]: homeSaveAutomationTool,
      [TOOL.homeDeleteAutomation]: homeDeleteAutomationTool,
      [TOOL.homeCameraSnapshot]: homeCameraSnapshotTool,
      [TOOL.homeNotify]: homeNotifyTool,
      [TOOL.homeHabits]: homeHabitsTool,
    };
  },
});
