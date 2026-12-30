import { type AlfredMessageMetadata, ANSWERED_ALREADY, type MessageRecord } from "@alfred/shared";
import { useAui, useAuiState } from "@assistant-ui/react";
import { useQuery } from "@tanstack/react-query";
import { Loader2Icon, SquareIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useDrafts } from "@/features/composer/drafts";
import { api } from "@/lib/api";
import { queryClient, queryKeys } from "@/lib/query";

// Chats whose reply the owner stopped from this page: messages waiting there don't send after it.
const stoppedHere = new Set<string>();

/** Asks the server to stop writing a chat's reply. It keeps what it wrote. */
export function stopReply(chatId: string) {
  stoppedHere.add(chatId);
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

// Chats this page has sent in: it receives their replies itself, so never needs the notice.
const sentHere = new Set<string>();

/**
 * Whether the server is writing the open chat's reply while this page isn't receiving it:
 * after a reload, or on another device.
 */
export function useWritingElsewhere(): boolean {
  const chatId = useAuiState((s) => s.threadListItem.remoteId);
  const receiving = useAuiState((s) => s.thread.isRunning);
  const { data: running = [] } = useRunningChats();
  const cutOff = useCutOff();
  if (receiving && chatId) sentHere.add(chatId);
  const isHere = receiving || (chatId && sentHere.has(chatId) && !cutOff);
  return Boolean(chatId && running.includes(chatId) && !isHere);
}

/** What browsers say when the connection drops part way, in Chrome, Safari and Firefox. */
const DROPPED = /network ?error|failed to fetch|load failed|connection was lost|input stream/i;
const messageOf = (error: unknown) =>
  (error as { message?: string } | undefined)?.message ?? String(error);
export const isDropped = (error: unknown) => DROPPED.test(messageOf(error));

/** Shown under a message that found no connection. */
export const NOT_SENT =
  "This didn't get to Alfred, as he can't be reached. Check your connection, then try again.";

/** What went wrong with the open chat's last reply. */
const useLastError = () =>
  useAuiState((s) => {
    const status = s.thread.messages.at(-1)?.status;
    return status?.type === "incomplete" && status.reason === "error"
      ? messageOf(status.error)
      : undefined;
  });

/** Whether the open chat's last reply lost its connection. The server may carry on writing it. */
function useCutOff(): boolean {
  const error = useLastError();
  return error !== undefined && (error === NOT_SENT || isDropped(error));
}

type Parts = { parts?: { toolCallId?: string; state?: string }[] };
const isWaitingState = (state?: string) =>
  state === undefined || /^(input-|approval-requested)/.test(state);

/**
 * Whether what waits for a yes or no here was answered on another device. Looked at every few
 * seconds while it waits, and when this page is looked at again.
 */
function useAnsweredElsewhere(chatId: string | undefined): boolean {
  const waiting = useAuiState((s) =>
    s.thread.messages
      .at(-1)
      ?.content.flatMap((part) =>
        part.type === "tool-call" && part.approval && part.approval.approved === undefined
          ? [part.toolCallId]
          : [],
      )
      .join(),
  );
  const { data: stored = [] } = useQuery({
    queryKey: ["answered", chatId, waiting],
    queryFn: () =>
      api<MessageRecord[]>(`/api/threads/${encodeURIComponent(chatId ?? "")}/messages`),
    enabled: Boolean(chatId && waiting),
    refetchInterval: 5000,
    refetchOnWindowFocus: "always",
  });
  const parts = stored.flatMap(({ content }) => (content as Parts).parts ?? []);
  return (
    Boolean(waiting) &&
    parts.some(
      ({ toolCallId, state }) =>
        toolCallId && waiting!.split(",").includes(toolCallId) && !isWaitingState(state),
    )
  );
}

/** Puts messages that were waiting to send back in the box, ahead of anything typed there. */
function takeBack(aui: ReturnType<typeof useAui>, chat: string, prompts: string[]) {
  useDrafts.getState().saveWaiting(chat, []);
  const typed = aui.composer().getState().text;
  const text = [...prompts, typed].filter(Boolean).join("\n\n");
  // Kept as unsent too, as the box is a new one once the chat has loaded again.
  useDrafts.getState().save(chat, text);
  aui.composer().setText(text);
}

/**
 * Shown under a chat whose reply the server is still writing when this page isn't receiving it.
 * It shows the words as they come, and the finished reply takes its place when it's done.
 */
export function StillWriting() {
  const aui = useAui();
  const chatId = useAuiState((s) => s.threadListItem.remoteId);
  const writing = useWritingElsewhere();
  const soFar = useQuery({
    queryKey: ["writing", chatId],
    queryFn: () =>
      api<{ text: string; tools: number; seconds: number }>(
        `/api/chat/${encodeURIComponent(chatId ?? "")}/writing`,
      ),
    enabled: writing,
    refetchInterval: 1000,
  });

  // Check again on opening a chat, as it may be one another page is waiting on.
  useEffect(() => {
    if (chatId) void queryClient.invalidateQueries({ queryKey: queryKeys.running });
  }, [chatId]);

  // The connection dropped: see whether the reply is still being written, or was finished meanwhile.
  const cutOff = useCutOff();
  useEffect(() => {
    if (!cutOff || !chatId) return;
    const look = async () => {
      const running = await api<string[]>("/api/chat/running").catch(() => undefined);
      if (!running) return;
      clearInterval(timer);
      queryClient.setQueryData(queryKeys.running, running);
      if (running.includes(chatId)) return;
      const saved = await api<MessageRecord[]>(
        `/api/threads/${encodeURIComponent(chatId)}/messages`,
      ).catch(() => []);
      // One that never got there is only on this page, and loading the chat would take it away.
      const mine = aui
        .thread()
        .getState()
        .messages.findLast(({ role }) => role === "user");
      if (!saved.some(({ id }) => id === mine?.id)) return;
      // Only a reply that was finished replaces the error: half of one, after a crash, would hide it.
      // One that waits for a yes, which didn't get there, has its buttons again.
      const last = saved.at(-1)?.content as Parts & { metadata?: AlfredMessageMetadata };
      const waits = last.parts?.some(({ state }) => state === "approval-requested");
      if (last.metadata?.durationMs || waits) await aui.threads().reloadMainThread();
    };
    const timer = window.setInterval(() => void look(), 3000);
    void look();
    return () => clearInterval(timer);
  }, [aui, chatId, cutOff]);

  // Answered on another device: show what came of it.
  const isAnswered = useAnsweredElsewhere(chatId);
  const isLate = useLastError() === ANSWERED_ALREADY;
  useEffect(() => {
    if (!chatId || (!isAnswered && !isLate)) return;
    if (isLate) toast.info(ANSWERED_ALREADY);
    // The rest of the reply doesn't come to this page.
    sentHere.delete(chatId);
    void queryClient.invalidateQueries({ queryKey: queryKeys.running });
    void aui.threads().reloadMainThread();
  }, [aui, chatId, isAnswered, isLate]);

  // Messages sent while this reply was being written, saved before the page went away.
  const waiting = useDrafts((s) => (chatId ? s.waiting[chatId] : undefined)) ?? [];

  // When the reply is done, load the chat again to show it, then send what was waiting, in turn.
  // A reply the owner stopped puts them back in the box instead.
  const wasWriting = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (wasWriting.current && wasWriting.current === chatId && !writing) {
      const prompts = useDrafts.getState().waiting[chatId] ?? [];
      const stopped = stoppedHere.delete(chatId);
      void aui
        .threads()
        .reloadMainThread()
        .then(() => {
          if (!prompts.length) return;
          if (stopped) return takeBack(aui, chatId, prompts);
          useDrafts.getState().saveWaiting(chatId, []);
          for (const prompt of prompts) {
            aui.composer().setText(prompt);
            aui.composer().send();
          }
        });
    }
    wasWriting.current = writing ? chatId : undefined;
  }, [aui, chatId, writing]);

  if (!writing || !chatId) return null;
  return (
    <div
      role="status"
      className="border-border bg-muted/40 text-muted-foreground mx-2 flex items-start gap-3 rounded-md border p-3 text-sm"
    >
      <Loader2Icon className="mt-0.5 size-4 shrink-0 animate-spin motion-reduce:animate-none" />
      <div className="min-w-0 flex-1">
        <p>
          Alfred is still writing this reply
          {soFar.data && soFar.data.seconds > 0 && (
            <>
              {", "}
              {soFar.data.seconds < 60
                ? `${soFar.data.seconds} s`
                : `${Math.floor(soFar.data.seconds / 60)} min`}{" "}
              so far
              {soFar.data.tools > 0 &&
                `, ${soFar.data.tools === 1 ? "1 tool" : `${soFar.data.tools} tools`} used`}
            </>
          )}
          . It will appear here when it's done.
        </p>
        {waiting.length > 0 && (
          <div className="mt-2">
            <p>Sends when this reply is done:</p>
            <ul aria-label="Waiting to send" className="text-foreground mt-1 space-y-1">
              {waiting.map((prompt, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the same text can wait twice.
                <li key={i} className="line-clamp-2">
                  {prompt}
                </li>
              ))}
            </ul>
            <Button
              variant="link"
              size="sm"
              className="h-auto p-0"
              onClick={() => takeBack(aui, chatId, waiting)}
            >
              Take them back
            </Button>
          </div>
        )}
        {soFar.data?.text && (
          <p className="text-foreground mt-2 leading-relaxed whitespace-pre-wrap">
            {soFar.data.text}
          </p>
        )}
      </div>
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
