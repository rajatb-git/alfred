import { useCallback, useEffect, useRef, useState } from "react";
import { settingsSectionOf } from "@/features/settings/route";
import { tripsRouteOf } from "@/features/trips/route";

/** The chat a path opens: "/chat/<id>". */
function chatIdOf(pathname: string): string | undefined {
  const match = /^\/chat\/([^/]+)\/?$/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : undefined;
}

/** "/chat/<id>" for a saved chat, "/" for a new one. */
const chatPath = (chatId: string | undefined) =>
  chatId ? `/chat/${encodeURIComponent(chatId)}` : "/";

/** Away for this long, the app opens on a new chat and not where it was left. */
const AWAY_MS = 30 * 60_000;
const LEFT_AT = "alfred:left-at";
/** Whether they come back after that long. Asked once each time, as the app is then open again. */
function wasAway(): boolean {
  const leftAt = localStorage.getItem(LEFT_AT);
  localStorage.removeItem(LEFT_AT);
  return Boolean(leftAt) && Date.now() - Number(leftAt) > AWAY_MS;
}

// The phone brings an app it had put away back with its last address. A link or a notification is
// a visit of its own, and opens what it names.
const [visit] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
if (wasAway() && visit?.type !== "navigate") window.history.replaceState(null, "", "/");

let openChat: string | undefined = chatIdOf(window.location.pathname);

/** The address of the chat that's open, even while a trip's page covers it. */
export const openChatPath = () => chatPath(openChat);

/**
 * Gives each chat its own address: the page opens the chat its address names, and the address
 * follows whichever chat is open. Settings keeps its own address while it's open, and so do the
 * trips, until another chat is picked.
 */
export function useChatAddress() {
  const [chatId, setChatId] = useState(() => chatIdOf(window.location.pathname));
  const last = useRef(chatId);
  const onThreadIdChange = useCallback((id: string | undefined) => {
    const changed = last.current !== id;
    last.current = id;
    openChat = id;
    setChatId(id);
    if (settingsSectionOf(window.location.pathname) !== null) return;
    if (tripsRouteOf(window.location.pathname)) {
      if (!changed) return;
      window.history.pushState(null, "", chatPath(id));
      // The trips page watches this to know that it's no longer open.
      window.dispatchEvent(new PopStateEvent("popstate"));
      return;
    }
    const path = chatPath(id);
    if (window.location.pathname !== path) {
      window.history.replaceState(window.history.state, "", path);
    }
  }, []);
  return { threadId: chatId, onThreadIdChange };
}

/** Runs `start` when the owner comes back after a while to an app that was open all along. */
export function useFreshStart(start: () => void) {
  const latest = useRef(start);
  latest.current = start;
  useEffect(() => {
    const onChange = () => {
      if (document.visibilityState === "hidden") localStorage.setItem(LEFT_AT, `${Date.now()}`);
      else if (wasAway()) latest.current();
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
}
