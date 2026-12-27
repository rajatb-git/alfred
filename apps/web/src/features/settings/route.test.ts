import { describe, expect, it } from "vitest";
import { SETTINGS_SECTIONS, settingsSectionOf } from "./route";

describe("settings addresses", () => {
  it("opens the page a path names, and only for settings paths", () => {
    expect(settingsSectionOf("/settings/accounts")).toBe("accounts");
    expect(settingsSectionOf("/settings/accounts/")).toBe("accounts");
    expect(settingsSectionOf("/settings")).toBe("index");
    expect(settingsSectionOf("/settings/nonsense")).toBe("index");
    expect(settingsSectionOf("/")).toBeNull();
    expect(settingsSectionOf("/settingsx")).toBeNull();
    expect(settingsSectionOf("/api/settings/accounts")).toBeNull();
  });
});

describe("the settings list", () => {
  it("has every page once", async () => {
    const { GROUPS } = await import("./pages");
    const listed = GROUPS.flatMap(({ pages }) => pages);
    expect(listed).toEqual([...SETTINGS_SECTIONS]);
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

describe("settings page helpers", () => {
  const now = Date.parse("2026-12-19T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it("says how long ago a browser was used", async () => {
    const { timeAgo } = await import("./parts");
    expect(timeAgo(ago(30_000), now)).toBe("just now");
    expect(timeAgo(ago(5 * 60_000), now)).toBe("5 minutes ago");
    expect(timeAgo(ago(60 * 60_000), now)).toBe("an hour ago");
    expect(timeAgo(ago(26 * 60 * 60_000), now)).toBe("yesterday");
    expect(timeAgo(ago(3 * 24 * 60 * 60_000), now)).toBe("3 days ago");
  });

  it("finds memories by every word searched, newest first", async () => {
    const { filterFacts } = await import("./MemorySettings");
    const facts = [
      { id: "a", fact: "My sister is called Maya", createdAt: "2026-12-01T00:00:00Z" },
      { id: "b", fact: "Maya likes tea", createdAt: "2026-12-05T00:00:00Z" },
      { id: "c", fact: "I take coffee black", createdAt: "2026-12-03T00:00:00Z" },
    ];
    expect(filterFacts(facts, "").map((f) => f.id)).toEqual(["b", "c", "a"]);
    expect(filterFacts(facts, "maya").map((f) => f.id)).toEqual(["b", "a"]);
    expect(filterFacts(facts, "maya sister").map((f) => f.id)).toEqual(["a"]);
  });

  it("says how big a model is on disk", async () => {
    const { diskSize } = await import("./ModelsSettings");
    expect(diskSize(4_700_000_000)).toBe("4.7 GB on disk");
    expect(diskSize(250_000_000)).toBe("250 MB on disk");
    expect(diskSize(0)).toBeNull();
  });

  it("says how quick a model has been, and which is quickest", async () => {
    const { speedLine, quickestModel } = await import("./ModelsSettings");
    expect(speedLine({ tokensPerSecond: 38, firstWordMs: 2100, replies: 12 })).toBe(
      "Writes about 38 tokens a second, first word after 2.1s, over 12 replies",
    );
    expect(speedLine({ tokensPerSecond: 9, firstWordMs: 45_000, replies: 1 })).toBe(
      "Writes about 9 tokens a second, first word after 45s, from 1 reply",
    );
    expect(speedLine(undefined)).toBeNull();
    const one = { tokensPerSecond: 9, firstWordMs: 1, replies: 1 };
    expect(quickestModel({ slow: one })).toBeNull();
    expect(quickestModel({ slow: one, fast: { ...one, tokensPerSecond: 40 } })).toBe("fast");
  });
});
