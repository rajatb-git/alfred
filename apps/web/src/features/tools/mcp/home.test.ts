import { describe, expect, it } from "vitest";
import {
  byArea,
  describeAction,
  humanise,
  parseIntentResult,
  parseLiveContext,
  parseMcpToolName,
  resultText,
  stateLabel,
  targetOf,
} from "./home";

const LIVE = `Live Context: An overview of the areas and the devices in this smart home:
- names: Kitchen Light
  domain: light
  state: 'on'
  areas: Kitchen
  attributes:
    brightness: '80'
- names: Front Door
  domain: lock
  state: 'unlocked'
  areas: Hallway
- names: Outdoor Temperature
  domain: sensor
  state: '6.2'
  areas: Garden
  attributes:
    unit_of_measurement: '°C'
- names: Coffee Machine
  domain: switch
  state: 'off'
  areas: Kitchen`;

describe("MCP tool names", () => {
  it("splits a namespaced tool into its server and tool", () => {
    expect(parseMcpToolName("mcp_ab12CD34_HassTurnOn")).toEqual({
      serverId: "mcp_ab12CD34",
      tool: "HassTurnOn",
    });
    expect(parseMcpToolName("mcp_ab12CD34_todo_get_items")?.tool).toBe("todo_get_items");
    expect(parseMcpToolName("gmail_search")).toBeNull();
  });
});

describe("Home Assistant results", () => {
  it("reads the text an MCP tool answered with", () => {
    expect(resultText({ content: [{ type: "text", text: "hi" }] })).toEqual({
      text: "hi",
      isError: false,
    });
    expect(resultText({ content: [{ type: "text", text: "no" }], isError: true })?.isError).toBe(
      true,
    );
    expect(resultText(undefined)).toBeUndefined();
  });

  it("reads an intent's successes and failures", () => {
    const text = JSON.stringify({
      speech: {},
      response_type: "action_done",
      data: {
        targets: [],
        success: [{ name: "Lounge Lamp", id: "light.lounge_lamp" }],
        failed: [],
      },
    });
    expect(parseIntentResult(text)).toEqual({
      success: [{ name: "Lounge Lamp", id: "light.lounge_lamp" }],
      failed: [],
      speech: undefined,
    });
    expect(parseIntentResult("Started")).toBeNull();
  });

  it("reads the live overview into entities by area", () => {
    const entities = parseLiveContext(LIVE);
    expect(entities).toHaveLength(4);
    expect(entities[0]).toEqual({
      name: "Kitchen Light",
      domain: "light",
      state: "on",
      area: "Kitchen",
      attributes: { brightness: "80" },
    });
    // The hallway's unlocked door puts it first.
    expect(byArea(entities).map((g) => [g.area, g.entities.length])).toEqual([
      ["Hallway", 1],
      ["Kitchen", 2],
      ["Garden", 1],
    ]);
    expect(stateLabel(entities[0]!)).toBe("On, 80%");
    expect(stateLabel(entities[1]!)).toBe("Unlocked");
    expect(stateLabel(entities[2]!)).toBe("6.2 °C");
  });
});

describe("describeAction", () => {
  it("names what a switch does by its domain", () => {
    expect(describeAction("HassTurnOff", { name: "Front Door", domain: ["lock"] })).toMatchObject({
      sentence: "Unlock Front Door",
      verb: "Unlock",
      working: "Unlocking",
      danger: true,
    });
    expect(describeAction("HassTurnOn", { name: "lock.front_door" }).sentence).toBe(
      "Lock Front door",
    );
    expect(describeAction("HassTurnOn", { area: "Kitchen", domain: ["light"] }).sentence).toBe(
      "Turn on the lights in Kitchen",
    );
    expect(describeAction("HassTurnOff", { area: "Downstairs" }).sentence).toBe(
      "Turn off everything in Downstairs",
    );
  });

  it("describes positions, temperatures, lists and scripts", () => {
    expect(describeAction("HassSetPosition", { name: "Garage Door", position: 100 })).toMatchObject(
      { sentence: "Open Garage Door", danger: true },
    );
    expect(
      describeAction("HassClimateSetTemperature", { name: "Hallway Thermostat", temperature: 21 })
        .sentence,
    ).toBe("Set Hallway Thermostat to 21°");
    expect(
      describeAction("HassListAddItem", { item: "eggs", name: "Shopping List" }).sentence,
    ).toBe("Add “eggs” to Shopping List");
    expect(describeAction("good_night", {})).toMatchObject({
      sentence: "Run “Good night”",
      working: "Running",
    });
  });

  it("reads names people can say", () => {
    expect(humanise("good_night")).toBe("Good night");
    expect(humanise("openTheGate")).toBe("Open the gate");
    expect(targetOf({ name: "Lamp", area: "Office" })).toBe("Lamp in Office");
  });
});
