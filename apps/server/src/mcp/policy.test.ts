import type { McpServerRecord } from "@alfred/shared";
import { describe, expect, it } from "vitest";
import { defaultRule, needsApproval } from "./policy";

const ha = (overrides: Partial<McpServerRecord> = {}) => ({
  kind: "home-assistant" as const,
  approval: "ask-actions" as const,
  toolOverrides: {},
  ...overrides,
});
const generic = (overrides: Partial<McpServerRecord> = {}) => ({
  ...ha(overrides),
  kind: "generic" as const,
});

describe("Home Assistant approvals", () => {
  it("runs reads without asking", () => {
    expect(needsApproval(ha(), "GetLiveContext")).toBe(false);
    expect(needsApproval(ha(), "GetDateTime")).toBe(false);
    expect(needsApproval(ha(), "todo_get_items", { todo_list: "Shopping" })).toBe(false);
  });

  it("switches lights on and off without asking", () => {
    expect(needsApproval(ha(), "HassTurnOn", { name: "Kitchen", domain: ["light"] })).toBe(false);
    expect(needsApproval(ha(), "HassTurnOff", { area: "Office", domain: ["light", "fan"] })).toBe(
      false,
    );
    expect(needsApproval(ha(), "HassTurnOn", { name: "light.desk_lamp" })).toBe(false);
  });

  it("asks before touching a lock, cover, alarm or heating", () => {
    expect(needsApproval(ha(), "HassTurnOn", { name: "Front door", domain: ["lock"] })).toBe(true);
    expect(needsApproval(ha(), "HassTurnOff", { name: "lock.front_door" })).toBe(true);
    expect(needsApproval(ha(), "HassTurnOff", { domain: ["light", "alarm_control_panel"] })).toBe(
      true,
    );
    expect(needsApproval(ha(), "HassSetPosition", { name: "Garage door", position: 100 })).toBe(
      true,
    );
    expect(needsApproval(ha(), "HassClimateSetTemperature", { temperature: 30 })).toBe(true);
  });

  it("asks when a switch names no domain", () => {
    expect(needsApproval(ha(), "HassTurnOff", { area: "Downstairs" })).toBe(true);
  });

  it("lets media, lists and timers through", () => {
    expect(needsApproval(ha(), "HassMediaPause", { area: "Lounge" })).toBe(false);
    expect(needsApproval(ha(), "HassListAddItem", { item: "Milk", name: "Shopping" })).toBe(false);
    expect(needsApproval(ha(), "HassStartTimer", { minutes: 10 })).toBe(false);
  });

  it("asks for scripts and tools it doesn't know", () => {
    expect(needsApproval(ha(), "open_the_gate")).toBe(true);
    expect(needsApproval(ha(), "HassSomethingNew")).toBe(true);
  });

  it("ignores read-only hints from Home Assistant", () => {
    expect(needsApproval(ha(), "open_the_gate", {}, { readOnlyHint: true })).toBe(true);
  });
});

describe("modes and overrides", () => {
  it("always asks, or never asks, when told to", () => {
    expect(needsApproval(ha({ approval: "always" }), "GetLiveContext")).toBe(true);
    expect(needsApproval(ha({ approval: "never" }), "HassTurnOn", { domain: ["lock"] })).toBe(
      false,
    );
  });

  it("puts a per-tool choice ahead of the mode", () => {
    const server = ha({ approval: "always", toolOverrides: { GetLiveContext: "auto" } });
    expect(needsApproval(server, "GetLiveContext")).toBe(false);
    const strict = ha({ toolOverrides: { HassTurnOn: "ask" } });
    expect(needsApproval(strict, "HassTurnOn", { domain: ["light"] })).toBe(true);
  });
});

describe("generic servers", () => {
  it("runs tools marked read-only and tools named like reads", () => {
    expect(needsApproval(generic(), "create_issue", {}, { readOnlyHint: true })).toBe(false);
    expect(needsApproval(generic(), "get_weather")).toBe(false);
    expect(needsApproval(generic(), "listFiles")).toBe(false);
    expect(needsApproval(generic(), "search")).toBe(false);
  });

  it("asks before anything else", () => {
    expect(needsApproval(generic(), "create_issue")).toBe(true);
    expect(needsApproval(generic(), "getaway_mode")).toBe(true);
    expect(needsApproval(generic(), "delete_file", {}, { destructiveHint: true })).toBe(true);
  });
});

describe("defaultRule", () => {
  it("says what each tool does before any per-tool choice", () => {
    expect(defaultRule(ha(), "GetLiveContext")).toBe("auto");
    expect(defaultRule(ha(), "HassTurnOn")).toBe("depends");
    expect(defaultRule(ha(), "HassSetPosition")).toBe("ask");
    expect(defaultRule(ha({ approval: "always" }), "HassTurnOn")).toBe("ask");
    expect(defaultRule(generic(), "get_weather")).toBe("auto");
  });
});
