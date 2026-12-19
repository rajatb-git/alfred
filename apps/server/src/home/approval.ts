import { services } from "../services";
import { callHome, getHome } from "./connection";

// Locks, the alarm and garage doors wait for the owner's OK. Everything else runs straight away.

const GUARDED_DOMAINS = new Set(["lock", "alarm_control_panel"]);

/** Cover services, so an automation's `cover.open_cover` isn't taken for a cover's name. */
const COVER_SERVICES = new Set([
  "cover.open_cover",
  "cover.close_cover",
  "cover.stop_cover",
  "cover.toggle",
  "cover.set_cover_position",
  "cover.open_cover_tilt",
  "cover.close_cover_tilt",
  "cover.stop_cover_tilt",
  "cover.set_cover_tilt_position",
  "cover.toggle_cover_tilt",
]);

const domainOf = (id: string) => id.split(".")[0] ?? "";

/** Entity ids in a value: one id, a list, or ids separated by commas. */
export function idsIn(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  return list
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Whether any of these is a garage door: named so, or a cover Home Assistant marks with the
 * garage device class. When Home Assistant can't say, Alfred asks.
 */
async function hasGarageDoor(ids: string[]): Promise<boolean> {
  if (ids.some((id) => id.includes("garage_door"))) return true;
  const covers = ids.filter((id) => domainOf(id) === "cover");
  if (covers.length === 0) return false;
  const home = await getHome(services().db);
  if (!home) return true;
  try {
    for (const id of covers) {
      const response = await callHome(home, `/api/states/${encodeURIComponent(id)}`);
      const state = (await response.json()) as { attributes?: { device_class?: unknown } };
      if (state.attributes?.device_class === "garage") return true;
    }
    return false;
  } catch {
    return true;
  }
}

/** Whether a service call waits for the owner's OK. */
export async function serviceAsks(input: {
  domain: string;
  entity_id?: unknown;
  data?: Record<string, unknown>;
}): Promise<boolean> {
  const domain = input.domain.trim().toLowerCase();
  if (GUARDED_DOMAINS.has(domain)) return true;
  const ids = [...idsIn(input.entity_id), ...idsIn(input.data?.entity_id)];
  if (ids.some((id) => GUARDED_DOMAINS.has(domainOf(id)))) return true;
  // No entity named (an area, a device, or "all"): that could take in the garage door.
  const everything = ids.length === 0 || ids.includes("all");
  if (everything && (domain === "cover" || domain === "homeassistant")) return true;
  return hasGarageDoor(ids);
}

/** Whether saving an automation waits: its actions would touch a lock, the alarm or a garage door. */
export async function automationAsks(actions: unknown): Promise<boolean> {
  const text = JSON.stringify(actions ?? []).toLowerCase();
  if (/\b(lock|alarm_control_panel)\.\w+/.test(text)) return true;
  const named = [...text.matchAll(/\b(?:cover|switch|button)\.\w+/g)]
    .map((match) => match[0])
    .filter((id) => !COVER_SERVICES.has(id));
  const usesCovers = [...COVER_SERVICES].some((service) => text.includes(service));
  if (usesCovers && !named.some((id) => domainOf(id) === "cover")) return true;
  return hasGarageDoor(named);
}
