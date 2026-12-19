import { describe, expect, it } from "vitest";
import { formatShortcut, isMac, matchShortcut, paletteFilter } from "./shortcuts";

const press = (
  key: string,
  mods: Partial<Record<"metaKey" | "ctrlKey" | "shiftKey" | "altKey", boolean>> = {},
) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

describe("matchShortcut", () => {
  it("uses ⌘ on a Mac and Ctrl elsewhere", () => {
    expect(matchShortcut(press("k", { metaKey: true }), true)).toBe("palette");
    expect(matchShortcut(press("k", { ctrlKey: true }), true)).toBeNull();
    expect(matchShortcut(press("k", { ctrlKey: true }), false)).toBe("palette");
    expect(matchShortcut(press("k", { metaKey: true }), false)).toBeNull();
  });

  it("tells shifted shortcuts apart and ignores plain keys", () => {
    expect(matchShortcut(press("O", { ctrlKey: true, shiftKey: true }), false)).toBe("new-chat");
    expect(matchShortcut(press("o", { ctrlKey: true }), false)).toBeNull();
    expect(matchShortcut(press("k"), false)).toBeNull();
    expect(matchShortcut(press("k", { ctrlKey: true, altKey: true }), false)).toBeNull();
    expect(matchShortcut(press(".", { ctrlKey: true }), false)).toBe("stop");
  });
});

describe("formatShortcut", () => {
  it("writes keys the way each system shows them", () => {
    expect(formatShortcut("new-chat", true)).toBe("⌘⇧O");
    expect(formatShortcut("new-chat", false)).toBe("Ctrl+Shift+O");
    expect(formatShortcut("focus", false)).toBe("Ctrl+/");
  });

  it("recognises Apple platforms", () => {
    expect(isMac("MacIntel")).toBe(true);
    expect(isMac("iPhone")).toBe(true);
    expect(isMac("Linux x86_64")).toBe(false);
  });
});

describe("paletteFilter", () => {
  it("needs every typed word, and ranks word starts above the middle of words", () => {
    expect(paletteFilter("theme light dark", "theme")).toBe(1);
    expect(paletteFilter("chat 1", "theme", ["The meeting notes"])).toBe(0);
    expect(paletteFilter("chat 1", "tell me", ["About Tell me about"])).toBe(1);
    expect(paletteFilter("chat 1", "ell", ["About Tell me about"])).toBe(0.5);
    expect(paletteFilter("anything", "")).toBe(1);
  });
});
