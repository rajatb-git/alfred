import { useEffect, useState } from "react";

/** The pages of the settings sheet, in the order the sheet lists them. */
export const SETTINGS_SECTIONS = [
  "accounts",
  "connections",
  "notifications",
  "schedules",
  "packages",
  "bills",
  "spending",
  "returns",
  "tax",
  "replies",
  "manuals",
  "models",
  "memory",
  "appearance",
  "sign-in",
  "infrastructure",
  "about",
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

const CHANGED = "alfred:settings-route";

/** Which settings page a path opens, if any: "/settings/accounts", or "/settings" for the first. */
export function settingsSectionOf(pathname: string): SettingsSection | null {
  const match = /^\/settings(?:\/([a-z-]+))?\/?$/.exec(pathname);
  if (!match) return null;
  const wanted = match[1] as SettingsSection | undefined;
  return wanted && SETTINGS_SECTIONS.includes(wanted) ? wanted : SETTINGS_SECTIONS[0];
}

/** The open settings page, following the address bar and the back button. */
export function useSettingsRoute(): SettingsSection | null {
  const [section, setSection] = useState(() => settingsSectionOf(window.location.pathname));
  useEffect(() => {
    const update = () => setSection(settingsSectionOf(window.location.pathname));
    window.addEventListener("popstate", update);
    window.addEventListener(CHANGED, update);
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(CHANGED, update);
    };
  }, []);
  return section;
}

export function openSettings(section: SettingsSection = SETTINGS_SECTIONS[0]) {
  const path = `/settings/${section}`;
  if (window.location.pathname === path) return;
  const opened = settingsSectionOf(window.location.pathname) !== null;
  // Opening from the chat adds a step the back button undoes; moving between pages doesn't.
  if (opened) window.history.replaceState(window.history.state, "", path);
  else window.history.pushState({ alfredSettings: true }, "", path);
  window.dispatchEvent(new Event(CHANGED));
}

export function closeSettings() {
  if (settingsSectionOf(window.location.pathname) === null) return;
  if ((window.history.state as { alfredSettings?: boolean } | null)?.alfredSettings) {
    window.history.back();
    return;
  }
  // Arrived straight at a settings address, as from Google's sign-in: there's no step to go back to.
  window.history.replaceState(null, "", "/");
  window.dispatchEvent(new Event(CHANGED));
}
