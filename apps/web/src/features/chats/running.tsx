import { useAui, useAuiState } from "@assistant-ui/react";
import { useQuery } from "@tanstack/react-query";
import { Loader2Icon, SquareIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { queryClient, queryKeys } from "@/lib/query";

/** Asks the server to stop writing a chat's reply. It keeps what it wrote. */
export function stopReply(chatId: string) {
  return fetch(`/api/chat/${encodeURIComponent(chatId)}/stop`, {
    method: "POST",
    credentials: "same-origin",
    keepalive: true,
  });
}

/** The chats the server is still writing a reply in, checked again every few seconds while any is. */
export function useRunningChats() {
  return useQuery({
    queryKey: queryKeys.running,
    queryFn: () => api<string[]>("/api/chat/running"),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (query.state.data?.length ? 3000 : false),
  });
}

/**
 * Shown under a chat whose reply the server is still writing, when this page isn't the one
 * receiving it: after a reload, or on another device. The reply appears when it's done.
 */
export function StillWriting() {
  const aui = useAui();
  const chatId = useAuiState((s) => s.threadListItem.remoteId);
  const receiving = useAuiState((s) => s.thread.isRunning);
  const { data: running = [] } = useRunningChats();
  // A chat this page has sent in is one it receives the reply for, so it never needs the notice.
  const [sentHere] = useState(() => new Set<string>());
  if (receiving && chatId) sentHere.add(chatId);
  const writing = Boolean(
    chatId && running.includes(chatId) && !receiving && !sentHere.has(chatId),
  );

  // Check again on opening a chat, as it may be one another page is waiting on.
  useEffect(() => {
    if (chatId) void queryClient.invalidateQueries({ queryKey: queryKeys.running });
  }, [chatId]);

  // When the reply is done, load the chat again to show it.
  const wasWriting = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (wasWriting.current && wasWriting.current === chatId && !writing) {
      void aui.threads().reloadMainThread();
    }
    wasWriting.current = writing ? chatId : undefined;
  }, [aui, chatId, writing]);

  if (!writing || !chatId) return null;
  return (
    <div
      role="status"
      className="border-border bg-muted/40 text-muted-foreground mx-2 flex items-center gap-3 rounded-md border p-3 text-sm"
    >
      <Loader2Icon className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
      <span className="min-w-0 flex-1">
        Alfred is still writing this reply. It will appear here when it's done.
      </span>
      <Button
        variant="outline"
        size="sm"
        className="h-7 gap-1.5"
        onClick={() => {
          void stopReply(chatId).then(() =>
            queryClient.invalidateQueries({ queryKey: queryKeys.running }),
          );
        }}
      >
        <SquareIcon className="size-3" />
        Stop
      </Button>
    </div>
  );
}
