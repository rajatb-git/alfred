export type ShortcutId = "palette" | "new-chat" | "focus" | "sidebar" | "stop" | "settings";

export type Shortcut = {
  id: ShortcutId;
  /** "mod" is ⌘ on a Mac and Ctrl elsewhere. */
  keys: { mod: true; shift?: boolean; key: string };
  label: string;
};

export const SHORTCUTS: Shortcut[] = [
  { id: "palette", keys: { mod: true, key: "k" }, label: "Search chats and commands" },
  { id: "new-chat", keys: { mod: true, shift: true, key: "o" }, label: "New chat" },
  { id: "focus", keys: { mod: true, key: "/" }, label: "Go to the message box" },
  { id: "sidebar", keys: { mod: true, key: "b" }, label: "Show or hide chats" },
  { id: "stop", keys: { mod: true, key: "." }, label: "Stop the reply" },
  { id: "settings", keys: { mod: true, key: "," }, label: "Settings" },
];

export const isMac = (platform = typeof navigator === "undefined" ? "" : navigator.platform) =>
  /mac|iphone|ipad|ipod/i.test(platform);

type KeyLike = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;

/** Which shortcut a key press is, if any. */
export function matchShortcut(event: KeyLike, mac = isMac()): ShortcutId | null {
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!mod || event.altKey) return null;
  const key = event.key.toLowerCase();
  const hit = SHORTCUTS.find((s) => s.keys.key === key && Boolean(s.keys.shift) === event.shiftKey);
  return hit?.id ?? null;
}

/** "⌘⇧O" on a Mac, "Ctrl+Shift+O" elsewhere. */
export function formatShortcut(id: ShortcutId, mac = isMac()): string {
  const shortcut = SHORTCUTS.find((s) => s.id === id);
  if (!shortcut) return "";
  const key = shortcut.keys.key.length === 1 ? shortcut.keys.key.toUpperCase() : shortcut.keys.key;
  if (mac) return `⌘${shortcut.keys.shift ? "⇧" : ""}${key}`;
  return ["Ctrl", shortcut.keys.shift && "Shift", key].filter(Boolean).join("+");
}

/**
 * The palette's matching: every typed word must appear, and items where a word starts with
 * what's typed rank first. cmdk's default fuzzy match lets "theme" pick a chat titled "the meeting".
 */
export function paletteFilter(value: string, search: string, keywords: string[] = []): number {
  const haystack = [value, ...keywords].join(" ").toLowerCase();
  const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return 1;
  if (!terms.every((t) => haystack.includes(t))) return 0;
  const words = haystack.split(/[^\p{L}\p{N}]+/u);
  return terms.every((t) => words.some((w) => w.startsWith(t))) ? 1 : 0.5;
}
