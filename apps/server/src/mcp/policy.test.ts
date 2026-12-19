import type { McpServerRecord } from "@alfred/shared";
import { describe, expect, it } from "vitest";
import { defaultRule, needsApproval } from "./policy";

const server = (overrides: Partial<McpServerRecord> = {}) => ({
  approval: "ask-actions" as const,
  toolOverrides: {},
  ...overrides,
});

describe("MCP approvals", () => {
  it("runs tools marked read-only and tools named like reads", () => {
    expect(needsApproval(server(), "create_issue", { readOnlyHint: true })).toBe(false);
    expect(needsApproval(server(), "get_weather")).toBe(false);
    expect(needsApproval(server(), "listFiles")).toBe(false);
    expect(needsApproval(server(), "search")).toBe(false);
  });

  it("asks before anything else", () => {
    expect(needsApproval(server(), "create_issue")).toBe(true);
    expect(needsApproval(server(), "getaway_mode")).toBe(true);
    expect(needsApproval(server(), "delete_file", { destructiveHint: true })).toBe(true);
  });

  it("always asks, or never asks, when told to", () => {
    expect(needsApproval(server({ approval: "always" }), "get_weather")).toBe(true);
    expect(needsApproval(server({ approval: "never" }), "delete_file")).toBe(false);
  });

  it("puts a per-tool choice ahead of the mode", () => {
    const relaxed = server({ approval: "always", toolOverrides: { get_weather: "auto" } });
    expect(needsApproval(relaxed, "get_weather")).toBe(false);
    const strict = server({ toolOverrides: { list_notes: "ask" } });
    expect(needsApproval(strict, "list_notes")).toBe(true);
  });

  it("says what each tool does before any per-tool choice", () => {
    expect(defaultRule(server(), "get_weather")).toBe("auto");
    expect(defaultRule(server(), "add_note")).toBe("ask");
    expect(defaultRule(server({ approval: "always" }), "get_weather")).toBe("ask");
  });
});
