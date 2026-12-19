import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { type McpFetch, setMcpFetch } from "../mcp/http";

type Entity = {
  id: string;
  name: string;
  area: string;
  state: string;
  attributes?: Record<string, string | number>;
};

type TodoItem = { summary: string; status: "needs_action" | "completed" };

const domainOf = (entity: Entity) => entity.id.split(".")[0] ?? "";

function homeEntities(): Entity[] {
  return [
    {
      id: "light.kitchen",
      name: "Kitchen Light",
      area: "Kitchen",
      state: "on",
      attributes: { brightness: 80 },
    },
    { id: "light.lounge_lamp", name: "Lounge Lamp", area: "Lounge", state: "off" },
    {
      id: "light.desk_lamp",
      name: "Desk Lamp",
      area: "Office",
      state: "on",
      attributes: { brightness: 100 },
    },
    { id: "light.bedroom", name: "Bedroom Light", area: "Bedroom", state: "off" },
    { id: "light.hallway", name: "Hallway Light", area: "Hallway", state: "off" },
    { id: "switch.coffee_machine", name: "Coffee Machine", area: "Kitchen", state: "off" },
    { id: "fan.office", name: "Office Fan", area: "Office", state: "off" },
    {
      id: "media_player.lounge_speaker",
      name: "Lounge Speaker",
      area: "Lounge",
      state: "playing",
      attributes: { media_title: "Kind of Blue", volume: 35 },
    },
    {
      id: "climate.hallway",
      name: "Hallway Thermostat",
      area: "Hallway",
      state: "heat",
      attributes: { current_temperature: 19.5, temperature: 20 },
    },
    { id: "lock.front_door", name: "Front Door", area: "Hallway", state: "locked" },
    { id: "cover.garage_door", name: "Garage Door", area: "Garage", state: "closed" },
    {
      id: "sensor.outdoor_temperature",
      name: "Outdoor Temperature",
      area: "Garden",
      state: "6.2",
      attributes: { unit_of_measurement: "°C" },
    },
    { id: "binary_sensor.back_door", name: "Back Door", area: "Kitchen", state: "off" },
    { id: "todo.shopping_list", name: "Shopping List", area: "Kitchen", state: "2" },
  ];
}

const target = {
  name: z.string().optional().describe("Name of a device or entity"),
  area: z.string().optional().describe("Name of an area"),
  floor: z.string().optional().describe("Name of a floor"),
  domain: z.array(z.string()).optional().describe("Domain of devices/entities in an area"),
  device_class: z.array(z.string()).optional().describe("Device class of devices/entities"),
};

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
});
const failure = (message: string) => ({
  content: [{ type: "text" as const, text: message }],
  isError: true,
});

/**
 * A stand-in for Home Assistant's MCP server (`/api/mcp`): its Assist tools, a small house
 * and the same result shapes. State changes stick for as long as the fake lives.
 */
export function createFakeHomeAssistant(options: { token?: string } = {}) {
  const entities = homeEntities();
  const shopping: TodoItem[] = [
    { summary: "Milk", status: "needs_action" },
    { summary: "Coffee beans", status: "needs_action" },
  ];
  const calls: { tool: string; args: Record<string, unknown> }[] = [];

  const lower = (s?: string) => s?.trim().toLowerCase();
  function match(args: { name?: string; area?: string; domain?: string[] }, domains?: string[]) {
    const wanted = args.domain?.length ? args.domain : domains;
    return entities.filter((e) => {
      if (args.name && lower(e.name) !== lower(args.name) && e.id !== lower(args.name))
        return false;
      if (args.area && lower(e.area) !== lower(args.area)) return false;
      if (wanted && !wanted.includes(domainOf(e))) return false;
      return true;
    });
  }
  const noMatch = (args: { name?: string; area?: string }) =>
    failure(
      `MatchFailedError: No device or entity named ${args.name ? `'${args.name}'` : "anything"}${
        args.area ? ` in area '${args.area}'` : ""
      }`,
    );
  const done = (changed: Entity[]) =>
    text({
      speech: {},
      response_type: "action_done",
      data: {
        targets: [],
        success: changed.map((e) => ({ name: e.name, type: "entity", id: e.id })),
        failed: [],
      },
    });

  const switchable = ["light", "switch", "fan", "media_player", "lock", "cover", "climate"];
  function turn(args: z.infer<z.ZodObject<typeof target>>, on: boolean) {
    const found = match(args, switchable);
    if (found.length === 0) return noMatch(args);
    for (const e of found) {
      const domain = domainOf(e);
      if (domain === "lock") e.state = on ? "locked" : "unlocked";
      else if (domain === "cover") e.state = on ? "open" : "closed";
      else if (domain === "media_player") e.state = on ? "playing" : "off";
      else if (domain === "climate") e.state = on ? "heat" : "off";
      else e.state = on ? "on" : "off";
    }
    return done(found);
  }

  function liveContext(): string {
    const lines = ["Live Context: An overview of the areas and the devices in this smart home:"];
    for (const e of entities) {
      lines.push(`- names: ${e.name}`, `  domain: ${domainOf(e)}`, `  state: '${e.state}'`);
      lines.push(`  areas: ${e.area}`);
      if (e.attributes) {
        lines.push("  attributes:");
        for (const [key, value] of Object.entries(e.attributes))
          lines.push(`    ${key}: '${value}'`);
      }
    }
    return lines.join("\n");
  }

  function build(): McpServer {
    const server = new McpServer({ name: "home-assistant", version: "2026.12.0" });
    const track =
      <A extends Record<string, unknown>, R>(tool: string, run: (args: A) => R) =>
      (args: A) => {
        calls.push({ tool, args });
        return run(args);
      };

    server.registerTool(
      "HassTurnOn",
      {
        description:
          "Turns on/opens/presses a device or entity. For locks, this performs a 'lock' action. Use for requests like 'turn on', 'activate', 'enable', or 'lock'.",
        inputSchema: z.object(target),
      },
      track("HassTurnOn", (args) => turn(args, true)),
    );
    server.registerTool(
      "HassTurnOff",
      {
        description:
          "Turns off/closes a device or entity. For locks, this performs an 'unlock' action. Use for requests like 'turn off', 'deactivate', 'disable', or 'unlock'.",
        inputSchema: z.object(target),
      },
      track("HassTurnOff", (args) => turn(args, false)),
    );
    server.registerTool(
      "HassLightSet",
      {
        description: "Sets the brightness percentage or color of a light",
        inputSchema: z.object({
          ...target,
          brightness: z.number().min(0).max(100).optional().describe("Brightness percentage"),
          color: z.string().optional().describe("Name of color"),
        }),
      },
      track("HassLightSet", (args) => {
        const found = match(args, ["light"]);
        if (found.length === 0) return noMatch(args);
        for (const e of found) {
          if (args.brightness !== undefined) {
            e.state = args.brightness > 0 ? "on" : "off";
            e.attributes = { ...e.attributes, brightness: args.brightness };
          }
          if (args.color) e.attributes = { ...e.attributes, color: args.color };
        }
        return done(found);
      }),
    );
    server.registerTool(
      "HassClimateSetTemperature",
      {
        description: "Sets the target temperature of a climate device or entity",
        inputSchema: z.object({ ...target, temperature: z.number() }),
      },
      track("HassClimateSetTemperature", (args) => {
        const found = match(args, ["climate"]);
        if (found.length === 0) return noMatch(args);
        for (const e of found) e.attributes = { ...e.attributes, temperature: args.temperature };
        return done(found);
      }),
    );
    server.registerTool(
      "HassSetPosition",
      {
        description: "Sets the position of a device or entity",
        inputSchema: z.object({ ...target, position: z.number().min(0).max(100) }),
      },
      track("HassSetPosition", (args) => {
        const found = match(args, ["cover", "valve"]);
        if (found.length === 0) return noMatch(args);
        for (const e of found) e.state = args.position > 0 ? "open" : "closed";
        return done(found);
      }),
    );
    for (const [tool, state, description] of [
      ["HassMediaPause", "paused", "Pauses a media player"],
      ["HassMediaUnpause", "playing", "Resumes a media player"],
    ] as const) {
      server.registerTool(
        tool,
        { description, inputSchema: z.object(target) },
        track(tool, (args) => {
          const found = match(args, ["media_player"]);
          if (found.length === 0) return noMatch(args);
          for (const e of found) e.state = state;
          return done(found);
        }),
      );
    }
    server.registerTool(
      "HassListAddItem",
      {
        description: "Add item to a todo list",
        inputSchema: z.object({ item: z.string(), name: z.string().describe("Name of the list") }),
      },
      track("HassListAddItem", (args) => {
        if (lower(args.name) !== "shopping list")
          return failure(`No to-do list named '${args.name}'`);
        shopping.push({ summary: args.item, status: "needs_action" });
        return text({
          speech: {},
          response_type: "action_done",
          data: {
            targets: [],
            success: [{ name: args.item, type: "entity", id: "todo.shopping_list" }],
            failed: [],
          },
        });
      }),
    );
    server.registerTool(
      "todo_get_items",
      {
        description: "Query a to-do list to find out what items are on it.",
        inputSchema: z.object({
          todo_list: z.string(),
          status: z.enum(["needs_action", "completed"]).optional(),
        }),
      },
      track("todo_get_items", (args) => {
        if (lower(args.todo_list) !== "shopping list") {
          return failure(`No to-do list named '${args.todo_list}'`);
        }
        const status = args.status ?? "needs_action";
        return text({
          success: true,
          result: shopping.filter((i) => i.status === status).map((i) => ({ ...i })),
        });
      }),
    );
    server.registerTool(
      "GetLiveContext",
      {
        description:
          "Provides real-time information about the CURRENT state, value, or mode of devices, sensors, entities, or areas. Use this tool for answering questions about current conditions (e.g., 'Is the light on?') and as the first step in conditional actions.",
        inputSchema: z.object({}),
      },
      track("GetLiveContext", () => text({ success: true, result: liveContext() })),
    );
    server.registerTool(
      "GetDateTime",
      { description: "Provides the current date and time.", inputSchema: z.object({}) },
      track("GetDateTime", () => {
        const now = new Date();
        return text({
          success: true,
          result: {
            date: now.toISOString().slice(0, 10),
            time: now.toISOString().slice(11, 19),
            timezone: "UTC",
            weekday: now.toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" }),
          },
        });
      }),
    );
    server.registerTool(
      "good_night",
      {
        description: "Good night: turns off the downstairs lights and locks the front door.",
        inputSchema: z.object({}),
      },
      track("good_night", () => {
        for (const e of entities) {
          if (domainOf(e) === "light" && e.area !== "Bedroom") e.state = "off";
          if (e.id === "lock.front_door") e.state = "locked";
        }
        return text({ success: true, result: "Started" });
      }),
    );
    return server;
  }

  const handler = createMcpHandler(() => build());
  const fetcher: McpFetch = async (url, init) => {
    const request = new Request(url, init);
    const expected = options.token;
    const auth = request.headers.get("authorization") ?? "";
    if (!auth.startsWith("Bearer ") || (expected !== undefined && auth !== `Bearer ${expected}`)) {
      return new Response("401: Unauthorized", { status: 401 });
    }
    return handler.fetch(request);
  };

  return {
    fetch: fetcher,
    calls,
    shopping,
    entity: (id: string) => entities.find((e) => e.id === id),
  };
}

export type FakeHomeAssistant = ReturnType<typeof createFakeHomeAssistant>;

/**
 * Fake mode: any Home Assistant address answers from the fake house; a token of
 * `wrong-token` is refused, to show what a bad token looks like. Other MCP servers are real.
 */
export function installFakeHomeAssistant(): FakeHomeAssistant {
  const fake = createFakeHomeAssistant();
  setMcpFetch((url, init) => {
    const parsed = new URL(String(url));
    if (parsed.pathname !== "/api/mcp") return fetch(url, init);
    const auth = new Headers(init?.headers).get("authorization");
    if (auth === "Bearer wrong-token") {
      return Promise.resolve(new Response("401: Unauthorized", { status: 401 }));
    }
    return fake.fetch(url, init);
  });
  return fake;
}
