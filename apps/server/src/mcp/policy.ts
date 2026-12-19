import type { McpServerRecord, McpToolRule } from "@alfred/shared";

export type ToolHints = { readOnlyHint?: boolean; destructiveHint?: boolean };

/** Home Assistant domains Alfred may switch without asking first. */
export const SAFE_DOMAINS = new Set([
  "light",
  "switch",
  "fan",
  "media_player",
  "scene",
  "input_boolean",
  "todo",
  "timer",
  "vacuum",
]);

/** Home Assistant tools that only read. */
const HA_READS = new Set([
  "GetLiveContext",
  "GetDateTime",
  "todo_get_items",
  "HassClimateGetTemperature",
  "HassTimerStatus",
]);

/** Tools that toggle whatever the model names, so the domain in the arguments decides. */
const HA_SWITCHES = new Set(["HassTurnOn", "HassTurnOff", "HassToggle"]);

/** Tools whose domain is fixed by the tool itself. */
const HA_IMPLIED_DOMAIN: Record<string, string> = {
  HassLightSet: "light",
  HassSetVolume: "media_player",
  HassSetVolumeRelative: "media_player",
  HassMediaPause: "media_player",
  HassMediaUnpause: "media_player",
  HassMediaNext: "media_player",
  HassMediaPrevious: "media_player",
  HassMediaSearchAndPlay: "media_player",
  HassFanSetSpeed: "fan",
  HassVacuumStart: "vacuum",
  HassVacuumReturnToBase: "vacuum",
  HassListAddItem: "todo",
  HassListCompleteItem: "todo",
  HassShoppingListAddItem: "todo",
  HassStartTimer: "timer",
  HassCancelTimer: "timer",
  HassCancelAllTimers: "timer",
  HassIncreaseTimer: "timer",
  HassDecreaseTimer: "timer",
  HassPauseTimer: "timer",
  HassUnpauseTimer: "timer",
  HassClimateSetTemperature: "climate",
  HassSetPosition: "cover",
};

const READ_VERBS = new Set([
  "get",
  "list",
  "search",
  "find",
  "read",
  "fetch",
  "query",
  "lookup",
  "describe",
  "show",
  "status",
]);

/** The first word of `get_weather`, `getWeather` or `GetWeather`. */
const firstWord = (name: string) => (/^[A-Za-z][a-z]*/.exec(name)?.[0] ?? "").toLowerCase();

const domainsIn = (args: Record<string, unknown>): string[] => {
  const raw = args.domain;
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  return list.filter((d): d is string => typeof d === "string").map((d) => d.trim().toLowerCase());
};

/** A Home Assistant entity id names its domain: `lock.front_door`. */
const domainsFromName = (args: Record<string, unknown>): string[] => {
  const name = typeof args.name === "string" ? args.name.trim().toLowerCase() : "";
  const match = /^([a-z_]+)\.[a-z0-9_]+$/.exec(name);
  return match?.[1] ? [match[1]] : [];
};

function homeAssistantAsks(toolName: string, args: Record<string, unknown>): boolean {
  if (HA_READS.has(toolName)) return false;
  if (HA_SWITCHES.has(toolName)) {
    const domains = [...domainsIn(args), ...domainsFromName(args)];
    // With no domain, "turn off everything downstairs" could include the alarm.
    return domains.length === 0 || domains.some((d) => !SAFE_DOMAINS.has(d));
  }
  const implied = HA_IMPLIED_DOMAIN[toolName];
  if (implied) return !SAFE_DOMAINS.has(implied);
  // Scripts and anything newer than this list.
  return true;
}

/**
 * Whether Alfred must ask before this MCP tool runs. Annotations are hints from the server,
 * so they only ever let a generic read through; they never waive a Home Assistant check.
 */
export function needsApproval(
  server: Pick<McpServerRecord, "kind" | "approval" | "toolOverrides">,
  toolName: string,
  args: Record<string, unknown> = {},
  hints?: ToolHints,
): boolean {
  const override = server.toolOverrides[toolName];
  if (override) return override === "ask";
  if (server.approval === "always") return true;
  if (server.approval === "never") return false;
  if (server.kind === "home-assistant") return homeAssistantAsks(toolName, args);
  if (hints?.readOnlyHint === true) return false;
  return !READ_VERBS.has(firstWord(toolName));
}

/** What a tool does with no per-tool choice, for Settings. */
export function defaultRule(
  server: Pick<McpServerRecord, "kind" | "approval">,
  toolName: string,
  hints?: ToolHints,
): McpToolRule {
  if (server.approval === "always") return "ask";
  if (server.approval === "never") return "auto";
  if (server.kind === "home-assistant" && HA_SWITCHES.has(toolName)) return "depends";
  return needsApproval({ ...server, toolOverrides: {} }, toolName, {}, hints) ? "ask" : "auto";
}
