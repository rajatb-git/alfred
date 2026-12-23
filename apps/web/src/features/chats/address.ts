import { useCallback, useRef, useState } from "react";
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
