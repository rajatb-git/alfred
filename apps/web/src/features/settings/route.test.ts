import { describe, expect, it } from "vitest";
import { settingsSectionOf } from "./route";

describe("settings addresses", () => {
  it("opens the page a path names, and only for settings paths", () => {
    expect(settingsSectionOf("/settings/accounts")).toBe("accounts");
    expect(settingsSectionOf("/settings/accounts/")).toBe("accounts");
    expect(settingsSectionOf("/settings")).toBe("accounts");
    expect(settingsSectionOf("/settings/nonsense")).toBe("accounts");
    expect(settingsSectionOf("/")).toBeNull();
    expect(settingsSectionOf("/settingsx")).toBeNull();
    expect(settingsSectionOf("/api/settings/accounts")).toBeNull();
  });
});

describe("account monograms", () => {
  it("uses what tells the owner's accounts apart", async () => {
    const { monogramOf } = await import("./AccountsSettings");
    expect(monogramOf({ email: "alex@gmail.com" })).toBe("G");
    expect(monogramOf({ email: "alex@lumen-studio.example", label: "work" })).toBe("W");
    expect(monogramOf({ email: "alex@fernhill.example", label: "  " })).toBe("F");
  });
});
