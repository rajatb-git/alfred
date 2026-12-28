import { useEffect, useState } from "react";

/** The pages of the settings, in the order they're listed. */
export const SETTINGS_SECTIONS = [
  "accounts",
  "connections",
  "notifications",
  "replies",
  "schedules",
  "packages",
  "returns",
  "bills",
  "spending",
  "tax",
  "manuals",
  "habits",
  "models",
  "memory",
  "appearance",
  "sign-in",
  "infrastructure",
  "about",
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
/** "index" is the list of them all, which a phone shows by itself. */
export type SettingsRoute = SettingsSection | "index";

const CHANGED = "alfred:settings-route";

/** What a path opens, if any: "/settings/accounts", or "/settings" for the list. */
export function settingsSectionOf(pathname: string): SettingsRoute | null {
  const match = /^\/settings(?:\/([a-z-]+))?\/?$/.exec(pathname);
  if (!match) return null;
  const wanted = match[1] as SettingsSection | undefined;
  return wanted && SETTINGS_SECTIONS.includes(wanted) ? wanted : "index";
}

/** What's open of the settings, following the address bar and the back button. */
export function useSettingsRoute(): SettingsRoute | null {
  const [route, setRoute] = useState(() => settingsSectionOf(window.location.pathname));
  useEffect(() => {
    const update = () => setRoute(settingsSectionOf(window.location.pathname));
    window.addEventListener("popstate", update);
    window.addEventListener(CHANGED, update);
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(CHANGED, update);
    };
  }, []);
  return route;
}

/** How many steps the back button has inside the settings, so closing can undo them all. */
const stepsIn = () =>
  (window.history.state as { alfredSettings?: number } | null)?.alfredSettings ?? 0;

export function openSettings(route: SettingsRoute = "index") {
  const path = route === "index" ? "/settings" : `/settings/${route}`;
  if (window.location.pathname === path) return;
  const from = settingsSectionOf(window.location.pathname);
  // Opening them, and a page from the list, are steps the back button undoes. Going from one page
  // to another isn't.
  if (from === null || from === "index") {
    const steps = from === null ? 1 : stepsIn() && stepsIn() + 1;
    window.history.pushState({ alfredSettings: steps }, "", path);
  } else window.history.replaceState(window.history.state, "", path);
  window.dispatchEvent(new Event(CHANGED));
}

/** Goes from a page to the list, as a phone's back button does. */
export function backToSettings() {
  if (stepsIn() > 1) window.history.back();
  else openSettings("index");
}

export function closeSettings() {
  if (settingsSectionOf(window.location.pathname) === null) return;
  if (stepsIn()) {
    window.history.go(-stepsIn());
    return;
  }
  // Arrived straight at a settings address, as from Google's sign-in: there's no step to go back to.
  window.history.replaceState(null, "", "/");
  window.dispatchEvent(new Event(CHANGED));
}
