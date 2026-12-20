import { useCallback, useState } from "react";
import { settingsSectionOf } from "@/features/settings/route";

/** The chat a path opens: "/chat/<id>". */
export function chatIdOf(pathname: string): string | undefined {
  const match = /^\/chat\/([^/]+)\/?$/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : undefined;
}

/** "/chat/<id>" for a saved chat, "/" for a new one. */
export const chatPath = (chatId: string | undefined) =>
  chatId ? `/chat/${encodeURIComponent(chatId)}` : "/";

/**
 * Gives each chat its own address: the page opens the chat its address names, and the address
 * follows whichever chat is open. Settings keeps its own address while it's open.
 */
export function useChatAddress() {
  const [chatId, setChatId] = useState(() => chatIdOf(window.location.pathname));
  const onThreadIdChange = useCallback((id: string | undefined) => {
    setChatId(id);
    if (settingsSectionOf(window.location.pathname) !== null) return;
    const path = chatPath(id);
    if (window.location.pathname !== path) {
      window.history.replaceState(window.history.state, "", path);
    }
  }, []);
  return { threadId: chatId, onThreadIdChange };
}
