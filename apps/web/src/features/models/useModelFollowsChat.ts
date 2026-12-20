import type { AlfredMessageMetadata } from "@alfred/shared";
import { type ThreadMessage, useAuiState } from "@assistant-ui/react";
import { useEffect, useRef } from "react";
import { useChatSettings } from "@/stores/chat-settings";
import { useModels } from "./useModels";

/** The model a chat's last reply came from. */
export function lastReplyModel(messages: readonly ThreadMessage[]): string | undefined {
  const reply = messages.findLast((message) => message.role === "assistant");
  return (reply?.metadata.custom as AlfredMessageMetadata | undefined)?.modelId;
}

/**
 * Sets the model picker when a chat opens: to the model the chat's last reply came from, if it's
 * still installed, and to the default for a new chat. Picking another model then lasts for that chat.
 */
export function useModelFollowsChat() {
  // The local id only changes on opening another chat, not when a new chat gets saved.
  const threadId = useAuiState((s) => s.threads.mainThreadId);
  const isNew = useAuiState((s) => s.threadListItem.remoteId === undefined);
  const loading = useAuiState((s) => s.thread.isLoading);
  const lastModel = useAuiState((s) => lastReplyModel(s.thread.messages));
  const { data } = useModels();
  const followed = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (followed.current === threadId || loading || !data) return;
    followed.current = threadId;
    const { setModelId } = useChatSettings.getState();
    if (isNew) {
      setModelId(null);
      return;
    }
    if (lastModel && data.models.some((model) => model.id === lastModel)) {
      setModelId(lastModel === data.defaultModelId ? null : lastModel);
    }
  }, [threadId, isNew, loading, lastModel, data]);
}
