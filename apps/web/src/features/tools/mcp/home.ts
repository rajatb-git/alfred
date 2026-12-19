/** `mcp_ab12CD34_HassTurnOn` → the server's id and the tool's own name. */
export function parseMcpToolName(name: string): { serverId: string; tool: string } | null {
  const match = /^(mcp_[A-Za-z0-9]+)_(.+)$/.exec(name);
  return match ? { serverId: match[1]!, tool: match[2]! } : null;
}

export const isMcpToolName = (name: string) => parseMcpToolName(name) !== null;

/** Home Assistant's Assist tools, so a card still knows them after the server is removed. */
export const looksLikeHomeAssistant = (tool: string) =>
  /^(Hass[A-Z]|GetLiveContext$|GetDateTime$|todo_get_items$)/.test(tool);

type McpContent = { type: string; text?: string };

/** The text an MCP tool answered with, and whether it said it failed. */
export function resultText(result: unknown): { text: string; isError: boolean } | undefined {
  if (result === undefined || result === null) return undefined;
  if (typeof result === "string") return { text: result, isError: false };
  const value = result as { content?: McpContent[]; isError?: boolean; error?: string };
  if (typeof value.error === "string") return { text: value.error, isError: true };
  const text = (value.content ?? [])
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text)
    .join("\n");
  return { text: text || JSON.stringify(result), isError: value.isError === true };
}

export type IntentTarget = { name: string; id?: string };
export type IntentResult = { success: IntentTarget[]; failed: IntentTarget[]; speech?: string };

/** An Assist intent's answer: `{response_type, data: {success, failed}}`. */
export function parseIntentResult(text: string): IntentResult | null {
  try {
    const value = JSON.parse(text) as {
      response_type?: string;
      speech?: { plain?: { speech?: string } };
      data?: { success?: IntentTarget[]; failed?: IntentTarget[] };
    };
    if (!value || typeof value !== "object" || !value.response_type) return null;
    return {
      success: value.data?.success ?? [],
      failed: value.data?.failed ?? [],
      speech: value.speech?.plain?.speech || undefined,
    };
  } catch {
    return null;
  }
}

/** A tool's `{success, result}` answer, such as GetLiveContext's text or a to-do list. */
export function parseToolResult(text: string): unknown {
  try {
    const value = JSON.parse(text) as { success?: boolean; result?: unknown };
    return value && typeof value === "object" && "result" in value ? value.result : value;
  } catch {
    return text;
  }
}

export type HomeEntity = {
  name: string;
  domain: string;
  state: string;
  area?: string;
  attributes: Record<string, string>;
};

const unquote = (value: string) =>
  value
    .trim()
    .replace(/^'(.*)'$/, "$1")
    .replace(/^"(.*)"$/, "$1");

/**
 * GetLiveContext's overview: a YAML list of `- names:` entries with domain, state, areas and
 * attributes. Anything it can't read is skipped rather than guessed.
 */
export function parseLiveContext(text: string): HomeEntity[] {
  const entities: HomeEntity[] = [];
  let current: HomeEntity | undefined;
  let inAttributes = false;
  for (const line of text.split("\n")) {
    const start = /^- names: (.+)$/.exec(line);
    if (start) {
      current = { name: unquote(start[1]!), domain: "", state: "", attributes: {} };
      entities.push(current);
      inAttributes = false;
      continue;
    }
    if (!current) continue;
    const attr = /^ {4}([\w-]+): (.*)$/.exec(line);
    if (inAttributes && attr) {
      current.attributes[attr[1]!] = unquote(attr[2]!);
      continue;
    }
    const field = /^ {2}([\w-]+):(?: (.*))?$/.exec(line);
    if (!field) continue;
    const [, key, raw = ""] = field;
    inAttributes = key === "attributes";
    if (key === "domain") current.domain = unquote(raw);
    else if (key === "state") current.state = unquote(raw);
    else if (key === "areas") current.area = unquote(raw).split(",")[0]?.trim();
  }
  return entities.filter((e) => e.domain);
}

/**
 * Entities grouped by area, in the order Home Assistant listed them, except that rooms with
 * something to look at (an unlocked door, an open garage) come first.
 */
export function byArea(entities: HomeEntity[]): { area: string; entities: HomeEntity[] }[] {
  const groups = new Map<string, HomeEntity[]>();
  for (const entity of entities) {
    const area = entity.area || "Elsewhere";
    groups.set(area, [...(groups.get(area) ?? []), entity]);
  }
  const list = [...groups].map(([area, items]) => ({ area, entities: items }));
  const flagged = (g: (typeof list)[number]) => (g.entities.some(isWarning) ? 0 : 1);
  return list
    .map((g, i) => ({ g, i }))
    .sort((a, b) => flagged(a.g) - flagged(b.g) || a.i - b.i)
    .map(({ g }) => g);
}

/** Home Assistant's Assist tools, named for people. Scripts keep their own names. */
export const HOME_TOOL_NAMES: Record<string, string> = {
  GetLiveContext: "Look around the house",
  GetDateTime: "Check the date and time",
  HassTurnOn: "Turn on, open or lock",
  HassTurnOff: "Turn off, close or unlock",
  HassToggle: "Switch over",
  HassLightSet: "Dim or colour a light",
  HassClimateSetTemperature: "Set the temperature",
  HassClimateGetTemperature: "Read the temperature",
  HassSetPosition: "Open or close part way",
  HassMediaPause: "Pause media",
  HassMediaUnpause: "Resume media",
  HassMediaNext: "Next track",
  HassMediaPrevious: "Previous track",
  HassMediaSearchAndPlay: "Find and play media",
  HassSetVolume: "Set the volume",
  HassListAddItem: "Add to a list",
  HassListCompleteItem: "Tick off a list item",
  HassShoppingListAddItem: "Add to the shopping list",
  todo_get_items: "Read a list",
  HassStartTimer: "Start a timer",
  HassCancelTimer: "Cancel a timer",
  HassCancelAllTimers: "Cancel all timers",
  HassTimerStatus: "Check timers",
  HassVacuumStart: "Start the vacuum",
  HassVacuumReturnToBase: "Send the vacuum home",
  HassFanSetSpeed: "Set a fan's speed",
  HassBroadcast: "Announce on speakers",
};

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
  unavailable: "Unavailable",
};

/** A short state for a chip: "On", "19.5 °C", "Open" for a door sensor. */
export function stateLabel(entity: HomeEntity): string {
  const { domain, state, attributes } = entity;
  if (domain === "sensor" && attributes.unit_of_measurement) {
    return `${state} ${attributes.unit_of_measurement}`;
  }
  if (domain === "binary_sensor")
    return state === "on" ? "Open" : state === "off" ? "Closed" : state;
  if (domain === "climate" && attributes.current_temperature) {
    return `${attributes.current_temperature}° now, set to ${attributes.temperature ?? "?"}°`;
  }
  if (domain === "light" && state === "on" && attributes.brightness) {
    return `On, ${attributes.brightness}%`;
  }
  if (domain === "todo") return `${state} to do`;
  return STATE_WORDS[state] ?? state;
}

/** Whether a chip should look lit: a light on, music playing, a door open. */
export function isActive(entity: HomeEntity): boolean {
  if (["on", "playing", "open", "opening", "unlocked", "heat", "cool"].includes(entity.state)) {
    return entity.domain !== "binary_sensor" || entity.state === "on";
  }
  return false;
}

/** Whether the state is one to point out: an unlocked door, an open garage. */
export function isWarning(entity: HomeEntity): boolean {
  return (
    (entity.domain === "lock" && entity.state === "unlocked") ||
    (entity.domain === "cover" && entity.state === "open") ||
    (entity.domain === "binary_sensor" && entity.state === "on")
  );
}

type Args = Record<string, unknown>;

const listOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

/** What an Assist call points at: "Front Door", "the lights in Kitchen", "everything in Office". */
export function targetOf(args: Args): string {
  const raw = typeof args.name === "string" ? args.name.trim() : "";
  // An entity id reads better as its name: lock.front_door → Front door.
  const name = /^[a-z_]+\.\w+$/.test(raw) ? humanise(raw.split(".")[1]!) : raw;
  const area = typeof args.area === "string" ? args.area.trim() : "";
  const floor = typeof args.floor === "string" ? args.floor.trim() : "";
  const domains = listOf(args.domain);
  const where = area || floor;
  if (name) return where ? `${name} in ${where}` : name;
  const what =
    domains.length === 1
      ? ({ light: "the lights", fan: "the fans", cover: "the blinds and doors", lock: "the locks" }[
          domains[0]!
        ] ?? `the ${domains[0]!.replace(/_/g, " ")}s`)
      : "everything";
  return where ? `${what} in ${where}` : what;
}

export type ActionWords = {
  /** "Unlock Front Door" */
  sentence: string;
  /** The approve button: "Unlock" */
  verb: string;
  /** While it runs: "Unlocking" */
  working: string;
  /** Afterwards: "Unlocked" */
  past: string;
  /** Opens something to the outside or lowers the home's guard. */
  danger: boolean;
};

const ing = (verb: string) => (verb.endsWith("e") ? `${verb.slice(0, -1)}ing` : `${verb}ing`);
const words = (verb: string, rest: string, past: string, danger = false): ActionWords => ({
  sentence: `${verb} ${rest}`,
  verb,
  working: ing(verb),
  past,
  danger,
});

/** `good_night` → "Good night". */
export const humanise = (name: string) => {
  const spaced = name
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
};

/** The action a Home Assistant call takes, in words for its card and buttons. */
export function describeAction(tool: string, args: Args): ActionWords {
  const target = targetOf(args);
  const domains = [
    ...listOf(args.domain),
    ...(typeof args.name === "string" && /^[a-z_]+\.\w+$/.test(args.name)
      ? [args.name.split(".")[0]!]
      : []),
  ];
  const has = (d: string) => domains.includes(d);
  switch (tool) {
    case "HassTurnOn":
      if (has("lock")) return words("Lock", target, "Locked");
      if (has("cover") || has("valve")) return words("Open", target, "Opened", true);
      return words("Turn on", target, "Turned on");
    case "HassTurnOff":
      if (has("lock")) return words("Unlock", target, "Unlocked", true);
      if (has("cover") || has("valve")) return words("Close", target, "Closed");
      if (has("alarm_control_panel")) return words("Turn off", target, "Turned off", true);
      return words("Turn off", target, "Turned off");
    case "HassToggle":
      return words("Switch", target, "Switched");
    case "HassSetPosition": {
      const position = Number(args.position);
      if (position >= 100) return words("Open", target, "Opened", true);
      if (position <= 0) return words("Close", target, "Closed");
      return words("Set", `${target} to ${position}% open`, "Set", true);
    }
    case "HassClimateSetTemperature":
      return words("Set", `${target} to ${String(args.temperature)}°`, "Set");
    case "HassLightSet":
      return args.brightness !== undefined
        ? words("Set", `${target} to ${String(args.brightness)}%`, "Set")
        : words("Change", `${target} to ${String(args.color ?? "a new colour")}`, "Changed");
    case "HassListAddItem":
      return words("Add", `“${String(args.item)}” to ${String(args.name)}`, "Added");
    case "HassListCompleteItem":
      return words("Tick off", `“${String(args.item)}” on ${String(args.name)}`, "Ticked off");
    case "HassMediaPause":
      return words("Pause", target === "everything" ? "the music" : target, "Paused");
    case "HassMediaUnpause":
      return words("Resume", target === "everything" ? "the music" : target, "Resumed");
    case "HassStartTimer":
      return words("Start", "a timer", "Started");
    default:
      return { ...words("Run", `“${humanise(tool)}”`, "Ran"), working: "Running" };
  }
}
