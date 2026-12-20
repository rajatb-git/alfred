import type { MessageRecord, ThreadRecord } from "@alfred/shared";
import {
  type RemoteThreadListAdapter,
  type ThreadHistoryAdapter,
  type ThreadMessage,
  useAui,
} from "@assistant-ui/react";
import { createAssistantStream } from "assistant-stream";
import { useMemo } from "react";
import { api, jsonBody } from "@/lib/api";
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

/** The text of the first few messages, which is all the title model needs. */
export function titleTranscript(messages: readonly ThreadMessage[]) {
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
    const threads = await api<ThreadRecord[]>("/api/threads");
    return { threads: threads.map(toMetadata) };
  },
  async initialize() {
    const thread = await api<ThreadRecord>("/api/threads", jsonBody({}));
    return { remoteId: thread.id };
  },
  async fetch(remoteId) {
    return toMetadata(await api<ThreadRecord>(`/api/threads/${encodeURIComponent(remoteId)}`));
  },
  rename: (remoteId, title) => patchThread(remoteId, { title }),
  archive: (remoteId) => patchThread(remoteId, { status: "archived" }),
  unarchive: (remoteId) => patchThread(remoteId, { status: "regular" }),
  delete: (remoteId) => api(`/api/threads/${encodeURIComponent(remoteId)}`, { method: "DELETE" }),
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
