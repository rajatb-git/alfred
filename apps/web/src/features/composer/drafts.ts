import { useAui, useAuiEvent, useAuiState } from "@assistant-ui/react";
import { useEffect } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

type DraftsState = {
  /** Unsent text by chat id; "new" is the chat that hasn't been sent yet. */
  drafts: Record<string, string>;
  /** Messages waiting to send by chat id, so a reload doesn't lose them. */
  waiting: Record<string, string[]>;
  save: (chat: string, text: string) => void;
  saveWaiting: (chat: string, prompts: string[]) => void;
};

/** Kept in this browser, so switching chats or reloading doesn't lose what was typed. */
export const useDrafts = create<DraftsState>()(
  persist(
    (set) => ({
      drafts: {},
      waiting: {},
      save: (chat, text) =>
        set((state) => {
          const { [chat]: _old, ...rest } = state.drafts;
          return { drafts: text.trim() ? { ...rest, [chat]: text } : rest };
        }),
      saveWaiting: (chat, prompts) =>
        set((state) => {
          const { [chat]: _old, ...rest } = state.waiting;
          return { waiting: prompts.length ? { ...rest, [chat]: prompts } : rest };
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
  const saveWaiting = useDrafts((s) => s.saveWaiting);
  const queue = useAuiState((s) => s.composer.queue);

  useEffect(() => {
    const { drafts } = useDrafts.getState();
    // Messages that were waiting when the page went away come back into the box, to send when
    // Alfred is done, ahead of anything typed but not sent. While this page still holds the
    // queue (switching chats), they're still waiting and stay out of the box.
    const queued = aui.composer.getState().queue.length > 0;
    const waiting = queued ? {} : useDrafts.getState().waiting;
    const saved = [...(waiting[chat] ?? []), drafts[chat] ?? ""].filter(Boolean).join("\n\n");
    if (saved && aui.composer.getState().isEmpty) aui.composer.setText(saved);
    if (waiting[chat]) {
      useDrafts.getState().saveWaiting(chat, []);
      useDrafts.getState().save(chat, saved);
    }
  }, [aui, chat]);

  useEffect(() => {
    saveWaiting(
      chat,
      queue.map((item) => item.prompt),
    );
  }, [chat, queue, saveWaiting]);

  useAuiEvent("composer.send", ({ messageId }) => {
    // An edit composer's send has a messageId; that text was never a draft.
    if (!messageId) save(chat, "");
  });

  return (text) => save(chat, text);
}
