import { useAui, useAuiEvent, useAuiState } from "@assistant-ui/react";
import { useEffect, useRef } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useRunningChats, useWritingElsewhere } from "@/features/chats/running";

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

/** New chats the server doesn't know of yet, as there was no connection when they began. */
export const notCreated = new Set<string>();

/** Keeps a message that didn't get to Alfred, so it's back in the box when its chat is opened again. */
export function keepUnsent(chat: string, text: string) {
  if (text) useDrafts.getState().save(notCreated.has(chat) ? "new" : chat, text);
}

/** Once it did get there. */
export function forgetUnsent(chat: string, text: string) {
  notCreated.delete(chat);
  const { drafts, save } = useDrafts.getState();
  for (const key of ["new", chat]) if (text && drafts[key] === text) save(key, "");
}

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
  // Waits for the chat list too: until it's in, a reloaded chat's address still shows a new chat.
  const listLoading = useAuiState((s) => s.threads.isLoading);
  const runningKnown = useRunningChats().isFetched && !listLoading;
  const writingElsewhere = useWritingElsewhere();
  // The chat whose saved text was last put back, so it's put back once per opening.
  const restored = useRef<string | null>(null);

  useEffect(() => {
    if (!runningKnown || restored.current === chat) return;
    restored.current = chat;
    const { drafts } = useDrafts.getState();
    // Messages that were waiting when the page went away come back into the box, to send when
    // Alfred is done, ahead of anything typed but not sent. They stay waiting while this page
    // still holds the queue (switching chats), or while the server is still writing the reply
    // on its own: then they send when it's done.
    const queued = aui.composer.getState().queue.length > 0;
    const waiting = queued || writingElsewhere ? {} : useDrafts.getState().waiting;
    const saved = [...(waiting[chat] ?? []), drafts[chat] ?? ""].filter(Boolean).join("\n\n");
    if (saved && aui.composer.getState().isEmpty) aui.composer.setText(saved);
    if (waiting[chat]) {
      useDrafts.getState().saveWaiting(chat, []);
      useDrafts.getState().save(chat, saved);
    }
  }, [aui, chat, runningKnown, writingElsewhere]);

  // Only a change to the queue is saved, so opening a chat doesn't wipe messages still waiting.
  const queueSeen = useRef({ chat, length: 0 });
  useEffect(() => {
    if (queueSeen.current.chat !== chat) queueSeen.current = { chat, length: 0 };
    if (queue.length === 0 && queueSeen.current.length === 0) return;
    queueSeen.current.length = queue.length;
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
