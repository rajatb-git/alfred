import type { HomeEntityView } from "@alfred/shared";
import { humanise } from "../mcp/format";

export { humanise };

/** `light.kitchen` → "light". */
export const domainOf = (id: string) => id.split(".")[0] ?? "";

/** `lock.front_door` → "Front door", for an entity Alfred hasn't seen the name of. */
export const nameFromId = (id: string) =>
  humanise(id.includes(".") ? id.slice(id.indexOf(".") + 1) : id);

const STATE_WORDS: Record<string, string> = {
  on: "On",
  off: "Off",
  locked: "Locked",
  unlocked: "Unlocked",
  open: "Open",
  closed: "Closed",
  opening: "Opening",
  closing: "Closing",
  playing: "Playing",
  paused: "Paused",
  idle: "Idle",
  heat: "Heating",
  cool: "Cooling",
  home: "Home",
  not_home: "Away",
  disarmed: "Disarmed",
  armed_home: "Armed, home",
  armed_away: "Armed, away",
  armed_night: "Armed, night",
  triggered: "Triggered",
  unavailable: "Unavailable",
  unknown: "Unknown",
};

const attribute = (entity: HomeEntityView, key: string) => entity.attributes?.[key];

/** A short state for a chip: "On, 80%", "6.2 °C", "Open" for a door sensor. */
export function stateLabel(entity: HomeEntityView): string {
  const domain = domainOf(entity.id);
  const { state } = entity;
  if (domain === "sensor" && entity.unit) return `${state} ${entity.unit}`;
  if (domain === "binary_sensor")
    return state === "on" ? "Open" : state === "off" ? "Closed" : state;
  const now = attribute(entity, "current_temperature");
  if (domain === "climate" && now !== undefined) {
    return `${now}° now, set to ${attribute(entity, "temperature") ?? "?"}°`;
  }
  const brightness = attribute(entity, "brightness");
  if (domain === "light" && state === "on" && brightness !== undefined) {
    return `On, ${brightness}%`;
  }
  return STATE_WORDS[state] ?? state;
}

/** A garage door, by how Home Assistant classes it or what it's called. */
export const isGarage = (entity: HomeEntityView) =>
  attribute(entity, "device_class") === "garage" || /garage/i.test(`${entity.id} ${entity.name}`);

/** Whether a chip should look lit: a light on, music playing, a door open. */
export function isActive(entity: HomeEntityView): boolean {
  return ["on", "playing", "open", "opening", "unlocked", "heat", "cool"].includes(entity.state);
}

/** Whether the state is one to point out: an unlocked door, an open garage, a door left open. */
export function isWarning(entity: HomeEntityView): boolean {
  const domain = domainOf(entity.id);
  return (
    (domain === "lock" && entity.state === "unlocked") ||
    (domain === "cover" && entity.state === "open" && isGarage(entity)) ||
    (domain === "binary_sensor" && entity.state === "on") ||
    (domain === "alarm_control_panel" && entity.state === "triggered")
  );
}

/**
 * Entities grouped by area, in the order Home Assistant listed them, except that rooms with
 * something to look at (an unlocked door, an open garage) come first.
 */
export function byArea(entities: HomeEntityView[]): { area: string; entities: HomeEntityView[] }[] {
  const groups = new Map<string, HomeEntityView[]>();
  for (const entity of entities) {
    const area = entity.area || "Elsewhere";
    groups.set(area, [...(groups.get(area) ?? []), entity]);
  }
  const list = [...groups].map(([area, items]) => ({ area, entities: items }));
  const flagged = (group: (typeof list)[number]) => (group.entities.some(isWarning) ? 0 : 1);
  return list
    .map((group, index) => ({ group, index }))
    .sort((a, b) => flagged(a.group) - flagged(b.group) || a.index - b.index)
    .map(({ group }) => group);
}

export type ServiceCall = {
  domain: string;
  service: string;
  entity_id?: string | string[];
  data?: Record<string, unknown>;
};

/** Every entity id a call names, at the top or inside its data. */
export function idsOf(call: Pick<ServiceCall, "entity_id" | "data">): string[] {
  const list = (value: unknown): string[] =>
    typeof value === "string"
      ? [value]
      : Array.isArray(value)
        ? value.filter((v): v is string => typeof v === "string")
        : [];
  return [...new Set([...list(call.entity_id), ...list(call.data?.entity_id)])];
}

const KINDS: Record<string, string> = {
  light: "the lights",
  switch: "the switches",
  fan: "the fans",
  cover: "the blinds and doors",
  lock: "the locks",
  media_player: "the speakers",
  climate: "the heating",
};

/** What a call points at: "Front door", "Kitchen and Hallway", "the lights in Kitchen". */
export function targetOf(call: ServiceCall, names: Record<string, string> = {}): string {
  const ids = idsOf(call);
  const named = ids.map((id) => names[id] ?? nameFromId(id));
  if (named.length > 3) return `${named.slice(0, 2).join(", ")} and ${named.length - 2} more`;
  if (named.length > 1) return `${named.slice(0, -1).join(", ")} and ${named.at(-1)}`;
  if (named.length === 1) return named[0]!;
  const what = KINDS[call.domain] ?? "everything";
  const area = call.data?.area_id;
  return typeof area === "string" ? `${what} in ${humanise(area)}` : what;
}

export type ActionWords = {
  /** "Unlock Front door", for the card. */
  sentence: string;
  /** The approve button: "Unlock". */
  verb: string;
  /** While it runs: "Unlocking Front door". */
  working: string;
  /** Afterwards: "Unlocked Front door". */
  done: string;
  /** Opens the house up or lowers its guard, so the button is red. */
  danger: boolean;
};

const words = (
  verb: string,
  working: string,
  done: string,
  rest: string,
  danger = false,
): ActionWords => ({
  sentence: `${verb} ${rest}`,
  verb,
  working: `${working} ${rest}`,
  done: `${done} ${rest}`,
  danger,
});

/** A Home Assistant service call, in words for its card and buttons. */
export function describeCall(call: ServiceCall, names: Record<string, string> = {}): ActionWords {
  const { domain, service, data = {} } = call;
  const target = targetOf(call, names);
  if (domain === "script" || domain === "scene") {
    const id = idsOf(call)[0];
    const name = service === "turn_on" && id ? (names[id] ?? nameFromId(id)) : humanise(service);
    return words("Run", "Running", "Ran", `“${name}”`);
  }
  switch (service) {
    case "unlock":
      return words("Unlock", "Unlocking", "Unlocked", target, true);
    case "lock":
      return words("Lock", "Locking", "Locked", target);
    case "open":
    case "open_cover":
    case "open_valve":
      return words("Open", "Opening", "Opened", target, true);
    case "close_cover":
    case "close_valve":
      return words("Close", "Closing", "Closed", target);
    case "stop_cover":
      return words("Stop", "Stopping", "Stopped", target);
    case "set_cover_position":
      return words("Set", "Setting", "Set", `${target} to ${String(data.position)}% open`);
    case "alarm_disarm":
      return words("Disarm", "Disarming", "Disarmed", target, true);
    case "alarm_arm_home":
    case "alarm_arm_away":
    case "alarm_arm_night":
    case "alarm_arm_vacation": {
      const mode = service.slice("alarm_arm_".length);
      return words("Arm", "Arming", "Armed", `${target} (${mode})`);
    }
    case "set_temperature":
      return words("Set", "Setting", "Set", `${target} to ${String(data.temperature)}°`);
    case "set_hvac_mode":
      return words("Set", "Setting", "Set", `${target} to ${humanise(String(data.hvac_mode))}`);
    case "media_pause":
      return words("Pause", "Pausing", "Paused", target);
    case "media_play":
      return words("Play", "Playing", "Played", target);
    case "media_next_track":
      return words("Skip", "Skipping", "Skipped", `the track on ${target}`);
    case "volume_set": {
      const volume = Math.round(Number(data.volume_level) * 100);
      return words("Set", "Setting", "Set", `the volume on ${target} to ${volume}%`);
    }
    case "trigger":
      return words("Run", "Running", "Ran", target);
    case "toggle":
      return words("Switch", "Switching", "Switched", target);
    case "turn_off":
      return domain === "alarm_control_panel"
        ? words("Turn off", "Turning off", "Turned off", target, true)
        : words("Turn off", "Turning off", "Turned off", target);
    case "turn_on":
      if (data.brightness_pct !== undefined) {
        return words("Set", "Setting", "Set", `${target} to ${String(data.brightness_pct)}%`);
      }
      return words("Turn on", "Turning on", "Turned on", target);
    default: {
      const what = humanise(service);
      return {
        sentence: `${what}: ${target}`,
        verb: "Go ahead",
        working: `${what}: ${target}`,
        done: `${what}: ${target}`,
        danger: false,
      };
    }
  }
}

/** Why a call waits for the owner, said once under it. */
export function whyItAsks(call: ServiceCall): string {
  const domains = new Set([call.domain, ...idsOf(call).map(domainOf)]);
  if (domains.has("lock")) return "Locks always wait for your OK.";
  if (domains.has("alarm_control_panel")) return "The alarm always waits for your OK.";
  if (domains.has("cover")) return "Garage doors always wait for your OK.";
  return "This one waits for your OK.";
}

export type SeriesSummary = { now: string; low?: number; high?: number; changes: number };

/** A history series in one line's worth: where it is now, its range, and how often it changed. */
export function summarise(points: { state: string }[]): SeriesSummary {
  const numbers = points.map((p) => Number(p.state)).filter((n) => Number.isFinite(n));
  let changes = 0;
  for (let i = 1; i < points.length; i++) {
    if (points[i]?.state !== points[i - 1]?.state) changes++;
  }
  return {
    now: points.at(-1)?.state ?? "",
    ...(numbers.length ? { low: Math.min(...numbers), high: Math.max(...numbers) } : {}),
    changes,
  };
}

const KIND_KEYS = ["trigger", "platform", "condition", "action", "service"];

/** One trigger, condition or action of an automation in a line: "time, at 07:00:00". */
export function stepText(step: Record<string, unknown>): string {
  const kind = KIND_KEYS.map((key) => step[key]).find((value) => typeof value === "string");
  const rest = Object.entries(step)
    .filter(([key]) => !KIND_KEYS.includes(key))
    .map(
      ([key, value]) =>
        `${humanise(key).toLowerCase()} ${typeof value === "string" ? value : JSON.stringify(value)}`,
    );
  return [kind, ...rest].filter(Boolean).join(", ");
}
