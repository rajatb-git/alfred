import sharp from "sharp";
import { type HomeFetch, setHomeFetch } from "../home/connection";
import { OWNER } from "../home/owner";

type Entity = {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  last_changed: string;
  area: string;
};

type Call = { domain: string; service: string; data: Record<string, unknown> };

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const domainOf = (id: string) => id.split(".")[0] ?? "";

function homeEntities(): Entity[] {
  const entity = (
    entity_id: string,
    friendly_name: string,
    area: string,
    state: string,
    attributes: Record<string, unknown> = {},
  ): Entity => ({
    entity_id,
    state,
    area,
    attributes: { friendly_name, ...attributes },
    last_changed: ago(90),
  });
  return [
    entity("light.kitchen", "Kitchen Light", "Kitchen", "on", { brightness: 204 }),
    entity("light.lounge_lamp", "Lounge Lamp", "Lounge", "off"),
    entity("light.desk_lamp", "Desk Lamp", "Office", "on", { brightness: 255 }),
    entity("light.bedroom", "Bedroom Light", "Bedroom", "off"),
    entity("light.hallway", "Hallway Light", "Hallway", "off"),
    entity("switch.coffee_machine", "Coffee Machine", "Kitchen", "off"),
    entity("fan.office", "Office Fan", "Office", "off"),
    entity("media_player.lounge_speaker", "Lounge Speaker", "Lounge", "playing", {
      media_title: "Kind of Blue",
      media_artist: "Miles Davis",
      volume_level: 0.35,
    }),
    entity("climate.hallway", "Hallway Thermostat", "Hallway", "heat", {
      current_temperature: 19.5,
      temperature: 20,
      hvac_modes: ["off", "heat"],
    }),
    entity("lock.front_door", "Front Door", "Hallway", "locked"),
    entity("cover.garage_door", "Garage Door", "Garage", "closed", { device_class: "garage" }),
    entity("cover.lounge_blinds", "Lounge Blinds", "Lounge", "open", {
      device_class: "blind",
      current_position: 100,
    }),
    entity("alarm_control_panel.house", "House Alarm", "Hallway", "disarmed"),
    entity("sensor.outdoor_temperature", "Outdoor Temperature", "Garden", "6.2", {
      device_class: "temperature",
      unit_of_measurement: "°C",
    }),
    entity("binary_sensor.back_door", "Back Door", "Kitchen", "off", { device_class: "door" }),
    entity("camera.front_door", "Front Door Camera", "Hallway", "idle"),
    entity("person.alex", "Alex", "", "home"),
    entity("zone.home", "Fernhill House", "", "1", { latitude: 41.9434, longitude: -87.6553 }),
    entity("zone.work", "Work", "", "0", { latitude: 41.8786, longitude: -87.6403 }),
    entity("person.owner", OWNER, "", "home", { latitude: 41.88, longitude: -87.63 }),
    entity("automation.porch_light_at_sunset", "Porch light at sunset", "", "on", {
      id: "1700000000001",
      last_triggered: ago(60 * 20),
    }),
    entity("automation.heating_schedule", "Heating schedule", "", "on", {
      last_triggered: ago(60 * 7),
    }),
    entity("script.good_night", "Good night", "", "off"),
  ];
}

/** The services the fake answers, with a few fields so the model can see what to send. */
const SERVICES: Record<string, Record<string, Record<string, string>>> = {
  light: {
    turn_on: { brightness_pct: "Brightness, 0 to 100", color_name: "A colour by name" },
    turn_off: {},
    toggle: {},
  },
  switch: { turn_on: {}, turn_off: {}, toggle: {} },
  fan: { turn_on: {}, turn_off: {}, toggle: {} },
  cover: { open_cover: {}, close_cover: {}, stop_cover: {}, set_cover_position: { position: "" } },
  lock: { lock: {}, unlock: {} },
  climate: { set_temperature: { temperature: "Target temperature" }, set_hvac_mode: {} },
  media_player: { media_play: {}, media_pause: {}, volume_set: { volume_level: "0 to 1" } },
  alarm_control_panel: { alarm_arm_away: {}, alarm_arm_home: {}, alarm_disarm: { code: "" } },
  script: { turn_on: {}, good_night: {} },
  automation: { trigger: {}, turn_on: {}, turn_off: {}, reload: {} },
  homeassistant: { turn_on: {}, turn_off: {}, toggle: {} },
  notify: { mobile_app_alex_phone: { message: "", title: "" } },
  persistent_notification: { create: { message: "", title: "" } },
};

/**
 * A stand-in for Home Assistant's REST API with a small house. Changes stick for as long as
 * the fake lives.
 */
export function createFakeHomeAssistant(options: { token?: string } = {}) {
  const entities = homeEntities();
  const calls: Call[] = [];
  const notifications: { service: string; message: string; title?: string }[] = [];
  const automations: Record<string, Record<string, unknown>> = {
    "1700000000001": {
      id: "1700000000001",
      alias: "Porch light at sunset",
      description: "",
      triggers: [{ trigger: "sun", event: "sunset" }],
      conditions: [],
      actions: [{ action: "light.turn_on", target: { entity_id: "light.hallway" } }],
      mode: "single",
    },
  };

  const find = (id: string) => entities.find((e) => e.entity_id === id);
  const view = ({ area: _area, ...state }: Entity) => state;
  const json = (value: unknown, status = 200) => Response.json(value, { status });

  /** Changes one entity as the service would; false when the service doesn't apply to it. */
  function apply(entity: Entity, domain: string, service: string, data: Record<string, unknown>) {
    const own = domainOf(entity.entity_id);
    const verb = domain === "homeassistant" ? service : `${domain}.${service}`;
    const on = (state: string) => {
      entity.state = state;
      entity.last_changed = new Date().toISOString();
    };
    if (own === "lock" && (verb === "lock.lock" || verb === "turn_on")) on("locked");
    else if (own === "lock" && (verb === "lock.unlock" || verb === "turn_off")) on("unlocked");
    else if (own === "cover" && (verb === "cover.open_cover" || verb === "turn_on")) on("open");
    else if (own === "cover" && (verb === "cover.close_cover" || verb === "turn_off")) on("closed");
    else if (verb === "climate.set_temperature") entity.attributes.temperature = data.temperature;
    else if (verb === "media_player.media_pause") on("paused");
    else if (verb === "media_player.media_play") on("playing");
    else if (verb === "alarm_control_panel.alarm_arm_away") on("armed_away");
    else if (verb === "alarm_control_panel.alarm_arm_home") on("armed_home");
    else if (verb === "alarm_control_panel.alarm_disarm") on("disarmed");
    else if (verb === "automation.trigger")
      entity.attributes.last_triggered = new Date().toISOString();
    else if (service === "turn_on" || service === "turn_off" || service === "toggle") {
      const next = service === "toggle" ? (entity.state === "on" ? "off" : "on") : service.slice(5);
      on(next);
      if (own === "light" && typeof data.brightness_pct === "number") {
        entity.attributes.brightness = Math.round(data.brightness_pct * 2.55);
      }
    } else return false;
    return true;
  }

  function callService(domain: string, service: string, data: Record<string, unknown>) {
    if (!SERVICES[domain]?.[service]) {
      return json({ message: `Service ${domain}.${service} not found.` }, 400);
    }
    calls.push({ domain, service, data });
    if (domain === "notify" || domain === "persistent_notification") {
      notifications.push({
        service: domain === "notify" ? service : "persistent_notification",
        message: String(data.message ?? ""),
        ...(data.title ? { title: String(data.title) } : {}),
      });
      return json([]);
    }
    if (
      domain === "script" &&
      (service === "good_night" || data.entity_id === "script.good_night")
    ) {
      const changed = entities.filter(
        (e) =>
          (domainOf(e.entity_id) === "light" && e.state === "on") ||
          e.entity_id === "lock.front_door",
      );
      for (const e of changed)
        apply(e, "homeassistant", e.entity_id.startsWith("lock") ? "turn_on" : "turn_off", {});
      return json(changed.map(view));
    }
    const ids = [data.entity_id].flat().filter((id): id is string => typeof id === "string");
    const areas = [data.area_id].flat().filter((a): a is string => typeof a === "string");
    const sameDomain = (e: Entity) =>
      domain === "homeassistant" || domainOf(e.entity_id) === domain;
    const targets = entities.filter((e) => {
      // The real one skips these without a word.
      if (e.state === "unavailable") return false;
      if (ids.includes("all")) return sameDomain(e);
      if (ids.length) return ids.includes(e.entity_id);
      if (areas.length) return areas.includes(e.area.toLowerCase()) && sameDomain(e);
      return domain !== "homeassistant" && sameDomain(e);
    });
    const changed = targets.filter((e) => apply(e, domain, service, data));
    return json(changed.map(view));
  }

  function history(ids: string[]) {
    return ids.map((id) => {
      const entity = find(id);
      if (!entity) return [];
      if (id === "sensor.outdoor_temperature") {
        return Array.from({ length: 24 }, (_, hour) => {
          const point = {
            state: (4 + 3 * Math.sin(((hour - 6) / 24) * 2 * Math.PI)).toFixed(1),
            last_changed: ago((24 - hour) * 60),
          };
          return hour === 0 ? { ...view(entity), ...point } : point;
        });
      }
      return [
        {
          ...view(entity),
          state: entity.state === "on" ? "off" : entity.state,
          last_changed: ago(600),
        },
        { state: entity.state, last_changed: entity.last_changed },
      ];
    });
  }

  /** At breakfast the owner makes coffee and shuts the garage, and an automation does the hallway light. */
  const habits = () =>
    Array.from({ length: 12 }, (_, i) => {
      const at = new Date(Date.now() - (i + 1) * 86_400_000);
      at.setHours(7, i % 3, 0, 0);
      const when = at.toISOString();
      return [
        { when, state: "on", entity_id: "switch.coffee_machine", context_user_id: "alex" },
        { when, state: "closed", entity_id: "cover.garage_door", context_user_id: "alex" },
        {
          when,
          state: "on",
          entity_id: "light.hallway",
          context_event_type: "automation_triggered",
          context_domain: "automation",
        },
      ];
    }).flat();
  const logbook = () => [
    {
      when: ago(60 * 20),
      name: "Porch light at sunset",
      message: "triggered by sunset",
      entity_id: "automation.porch_light_at_sunset",
    },
    {
      when: ago(60 * 9),
      name: "Front Door",
      message: "was unlocked",
      entity_id: "lock.front_door",
    },
    {
      when: ago(60 * 9 - 2),
      name: "Front Door",
      message: "was locked",
      entity_id: "lock.front_door",
    },
    {
      when: ago(60 * 5),
      name: "Back Door",
      message: "was opened",
      entity_id: "binary_sensor.back_door",
    },
    {
      when: ago(60 * 5 - 1),
      name: "Back Door",
      message: "was closed",
      entity_id: "binary_sensor.back_door",
    },
    { when: ago(60), name: "Alex", message: "arrived home", entity_id: "person.alex" },
  ];

  function saveAutomation(id: string, config: Record<string, unknown>) {
    const triggers = config.triggers;
    const actions = config.actions;
    if (
      !Array.isArray(triggers) ||
      !triggers.length ||
      !Array.isArray(actions) ||
      !actions.length
    ) {
      return json(
        { message: "Message malformed: required key not provided @ data['triggers']" },
        400,
      );
    }
    automations[id] = { id, ...config };
    const alias = String(config.alias ?? id);
    const existing = entities.find((e) => e.attributes.id === id);
    if (existing) existing.attributes.friendly_name = alias;
    else {
      const slug = alias
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "");
      entities.push({
        entity_id: `automation.${slug}`,
        state: "on",
        area: "",
        attributes: { friendly_name: alias, id },
        last_changed: new Date().toISOString(),
      });
    }
    return json({ result: "ok" });
  }

  const handle: HomeFetch = async (url, init) => {
    const request = new Request(url, init);
    const auth = request.headers.get("authorization") ?? "";
    if (
      !auth.startsWith("Bearer ") ||
      (options.token !== undefined && auth !== `Bearer ${options.token}`)
    ) {
      return new Response("401: Unauthorized", { status: 401 });
    }
    const { pathname, searchParams } = new URL(request.url);
    const method = request.method;
    const body =
      method === "POST"
        ? ((await request.json().catch(() => ({}))) as Record<string, unknown>)
        : {};
    const parts = pathname.split("/").map(decodeURIComponent);

    if (pathname === "/api/") return json({ message: "API running." });
    if (pathname === "/api/config")
      return json({ location_name: "Fernhill", version: "2026.12.2" });
    if (pathname === "/api/states") return json(entities.map(view));
    if (parts[2] === "states" && parts[3]) {
      const entity = find(parts[3]);
      return entity ? json(view(entity)) : json({ message: "Entity not found." }, 404);
    }
    if (pathname === "/api/template") {
      return new Response(entities.map((e) => `${e.entity_id}=${e.area}`).join("\n"));
    }
    if (pathname === "/api/services") {
      return json(
        Object.entries(SERVICES).map(([domain, services]) => ({
          domain,
          services: Object.fromEntries(
            Object.entries(services).map(([name, fields]) => [
              name,
              {
                description: `${name.replace(/_/g, " ")} (${domain})`,
                fields: Object.fromEntries(
                  Object.entries(fields).map(([field, description]) => [field, { description }]),
                ),
              },
            ]),
          ),
        })),
      );
    }
    if (parts[2] === "services" && parts[3] && parts[4]) {
      const answer = callService(parts[3], parts[4], body);
      if (!searchParams.has("return_response") || !answer.ok) return answer;
      return json({ changed_states: await answer.json(), service_response: {} });
    }
    if (parts[2] === "history") {
      return json(history((searchParams.get("filter_entity_id") ?? "").split(",")));
    }
    if (parts[2] === "logbook") {
      const only = searchParams.get("entity");
      // Alfred asks for many at once when he looks for habits.
      if (only?.includes(",")) {
        return json(habits().filter(({ entity_id }) => only.split(",").includes(entity_id)));
      }
      return json(logbook().filter((entry) => !only || entry.entity_id === only));
    }
    // Frigate's integration serves a review's snapshot through Home Assistant.
    if (parts[2] === "frigate" && parts.at(-1) === "snapshot.jpg") {
      const picture = await sharp({
        create: { width: 64, height: 48, channels: 3, background: "#5a4728" },
      })
        .jpeg()
        .toBuffer();
      return new Response(new Uint8Array(picture), { headers: { "content-type": "image/jpeg" } });
    }
    if (parts[2] === "camera_proxy") {
      if (parts[3] !== "camera.front_door") return json({ message: "Entity not found." }, 404);
      const picture = await sharp({
        create: { width: 64, height: 48, channels: 3, background: "#28475a" },
      })
        .jpeg()
        .toBuffer();
      return new Response(new Uint8Array(picture), { headers: { "content-type": "image/jpeg" } });
    }
    if (parts[2] === "config" && parts[3] === "automation" && parts[5]) {
      const id = parts[5];
      if (method === "POST") return saveAutomation(id, body);
      if (!automations[id]) return json({ message: "Resource not found" }, 404);
      if (method === "DELETE") {
        delete automations[id];
        const index = entities.findIndex((e) => e.attributes.id === id);
        if (index >= 0) entities.splice(index, 1);
        return json({ result: "ok" });
      }
      return json(automations[id]);
    }
    return json({ message: "Not found" }, 404);
  };

  return { fetch: handle, calls, notifications, automations, entity: find };
}

export type FakeHomeAssistant = ReturnType<typeof createFakeHomeAssistant>;

/**
 * Fake mode: any Home Assistant address answers from the fake house; a token of
 * `wrong-token` is refused, to show what a bad token looks like.
 */
export function installFakeHomeAssistant(): FakeHomeAssistant {
  const fake = createFakeHomeAssistant();
  setHomeFetch((url, init) => {
    const auth = new Headers(init?.headers).get("authorization");
    if (auth === "Bearer wrong-token") {
      return Promise.resolve(new Response("401: Unauthorized", { status: 401 }));
    }
    return fake.fetch(url, init);
  });
  return fake;
}
