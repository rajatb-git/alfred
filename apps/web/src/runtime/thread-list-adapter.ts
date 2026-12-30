import type { MessageRecord, ThreadRecord } from "@alfred/shared";
import {
  type RemoteThreadListAdapter,
  type ThreadHistoryAdapter,
  type ThreadMessage,
  useAui,
} from "@assistant-ui/react";
import { createAssistantStream } from "assistant-stream";
import { useMemo } from "react";
import { toast } from "sonner";
import { ApiError, api, jsonBody } from "@/lib/api";
import { useChatSettings } from "@/stores/chat-settings";

type RemoteThreadMetadata = Awaited<ReturnType<RemoteThreadListAdapter["fetch"]>>;

const toMetadata = (thread: ThreadRecord): RemoteThreadMetadata => ({
  remoteId: thread.id,
  status: thread.status,
  title: thread.title ?? undefined,
  lastMessageAt: new Date(thread.updatedAt),
});

const patchThread = (id: string, patch: { title?: string | null; status?: string }) =>
  api(`/api/threads/${encodeURIComponent(id)}`, jsonBody(patch, "PATCH"));

/** How long a deleted chat can still be brought back with Undo before the server deletes it. */
export const UNDO_DELETE_MS = 10_000;
const deleting = new Map<string, ReturnType<typeof setTimeout>>();

// Chats waiting to be deleted are noted here too. If the page closes before it can tell the
// server, as a phone often closes an app without warning, they're deleted when Alfred next opens.
const LEFT_TO_DELETE = "alfred-left-to-delete";
const leftToDelete = (): string[] => JSON.parse(localStorage.getItem(LEFT_TO_DELETE) ?? "[]");
const setLeftToDelete = (ids: string[]) =>
  localStorage.setItem(LEFT_TO_DELETE, JSON.stringify(ids));

async function deleteNow(remoteId: string) {
  clearTimeout(deleting.get(remoteId));
  deleting.delete(remoteId);
  const response = await fetch(`/api/threads/${encodeURIComponent(remoteId)}`, {
    method: "DELETE",
    credentials: "same-origin",
    keepalive: true,
  }).catch(() => null);
  if (response && (response.ok || response.status === 404)) {
    setLeftToDelete(leftToDelete().filter((id) => id !== remoteId));
  }
}

/** Keeps a chat that is waiting to be deleted. False when it's too late. */
export function undoDelete(remoteId: string): boolean {
  if (!deleting.has(remoteId)) return false;
  clearTimeout(deleting.get(remoteId));
  deleting.delete(remoteId);
  setLeftToDelete(leftToDelete().filter((id) => id !== remoteId));
  return true;
}

// Leaving the page doesn't save a chat from being deleted.
window.addEventListener("pagehide", () => {
  for (const remoteId of [...deleting.keys()]) void deleteNow(remoteId);
});

/** The text of the first few messages, which is all the title model needs. */
function titleTranscript(messages: readonly ThreadMessage[]) {
  return messages.slice(0, 4).map((message) => ({
    role: message.role,
    content: message.content
      .filter((part) => part.type === "text")
      .map((part) => ({ type: "text", text: part.type === "text" ? part.text : "" })),
  }));
}

/** Loads and saves the messages of whichever chat is open, in the AI SDK's own format. */
function useThreadAdapters() {
  const aui = useAui();
  const history = useMemo<ThreadHistoryAdapter>(
    () => ({
      // useChatRuntime only calls the withFormat variant below.
      load: async () => ({ messages: [] }),
      append: async () => {},
      withFormat: (format) => {
        const save = async (item: Parameters<typeof format.encode>[0]) => {
          const { remoteId } = await aui.threadListItem.initialize();
          const id = format.getId(item.message);
          const content = format.encode(item) as { metadata?: object };
          // The stop button's "cancelled" lives only in this page, so the saved reply records it.
          const status = aui.thread.getState().messages.find((m) => m.id === id)?.status;
          if (status?.type === "incomplete" && status.reason === "cancelled") {
            content.metadata = { ...content.metadata, stopped: true };
          }
          const record: MessageRecord = {
            id,
            parent_id: item.parentId,
            format: format.format,
            content,
          };
          await api(`/api/threads/${encodeURIComponent(remoteId)}/messages`, jsonBody(record));
        };
        return {
          async load() {
            const { remoteId } = aui.threadListItem.getState();
            if (!remoteId) return { messages: [] };
            const records = await api<MessageRecord[]>(
              `/api/threads/${encodeURIComponent(remoteId)}/messages`,
            );
            return {
              messages: records.map((record) =>
                format.decode(record as Parameters<typeof format.decode>[0]),
              ),
            };
          },
          append: save,
          update: save,
        };
      },
    }),
    [aui],
  );
  return useMemo(() => ({ history }), [history]);
}

export const threadListAdapter: RemoteThreadListAdapter = {
  storeKey: "alfred",
  async list() {
    // Finish deleting what an earlier page left waiting, so it doesn't come back in the list.
    await Promise.all(
      leftToDelete()
        .filter((id) => !deleting.has(id))
        .map(deleteNow),
    );
    const threads = await api<ThreadRecord[]>("/api/threads");
    return { threads: threads.map(toMetadata) };
  },
  async initialize() {
    const thread = await api<ThreadRecord>("/api/threads", jsonBody({}));
    return { remoteId: thread.id };
  },
  async fetch(remoteId) {
    try {
      return toMetadata(await api<ThreadRecord>(`/api/threads/${encodeURIComponent(remoteId)}`));
    } catch (error) {
      // An address or an old notification can name a chat that's gone. A new one opens then.
      if (error instanceof ApiError && error.status === 404) {
        window.history.replaceState(window.history.state, "", "/");
        toast("That chat isn't there any more, so this is a new one.");
      } else toast.error("Couldn't open that chat. Reload the page to try again.");
      throw error;
    }
  },
  rename: (remoteId, title) => patchThread(remoteId, { title }),
  archive: (remoteId) => patchThread(remoteId, { status: "archived" }),
  unarchive: (remoteId) => patchThread(remoteId, { status: "regular" }),
  // The chat leaves the list at once; the server deletes it once Undo has had its chance.
  delete: async (remoteId) => {
    setLeftToDelete([...leftToDelete(), remoteId]);
    deleting.set(
      remoteId,
      setTimeout(() => void deleteNow(remoteId), UNDO_DELETE_MS),
    );
  },
  async generateTitle(remoteId, messages) {
    const { modelId } = useChatSettings.getState();
    const { title } = await api<{ title: string }>(
      `/api/threads/${encodeURIComponent(remoteId)}/title`,
      jsonBody({ messages: titleTranscript(messages), modelId: modelId ?? undefined }),
    );
    return createAssistantStream((controller) => {
      controller.appendText(title);
    });
  },
  unstable_useAdapters: useThreadAdapters,
};
