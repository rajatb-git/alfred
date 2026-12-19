import { useAui, useAuiEvent, useAuiState } from "@assistant-ui/react";
import { useEffect } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

type DraftsState = {
  /** Unsent text by chat id; "new" is the chat that hasn't been sent yet. */
  drafts: Record<string, string>;
  save: (chat: string, text: string) => void;
};

/** Kept in this browser, so switching chats or reloading doesn't lose what was typed. */
export const useDrafts = create<DraftsState>()(
  persist(
    (set) => ({
      drafts: {},
      save: (chat, text) =>
        set((state) => {
          const { [chat]: _old, ...rest } = state.drafts;
          return { drafts: text.trim() ? { ...rest, [chat]: text } : rest };
        }),
    }),
    { name: "alfred.drafts" },
  ),
);

/**
 * Puts a chat's unsent text back in the box when the chat opens, and forgets it once sent.
 * Returns what to call as the owner types.
 */
export function useComposerDraft(): (text: string) => void {
  const aui = useAui();
  const chat = useAuiState((s) => s.threadListItem.remoteId ?? "new");
  const save = useDrafts((s) => s.save);

  useEffect(() => {
    const saved = useDrafts.getState().drafts[chat];
    if (saved && aui.composer.getState().isEmpty) aui.composer.setText(saved);
  }, [aui, chat]);

  useAuiEvent("composer.send", ({ messageId }) => {
    // An edit composer's send has a messageId; that text was never a draft.
    if (!messageId) save(chat, "");
  });

  return (text) => save(chat, text);
}
