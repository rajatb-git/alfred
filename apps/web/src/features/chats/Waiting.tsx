import { useAuiState } from "@assistant-ui/react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useCurrentModel } from "@/features/models/useModels";
import { api } from "@/lib/api";
import { useRunningChats } from "./running";

/** How long a reply can show nothing before the dot says what it's waiting for. */
const SAY_AFTER_S = 3;
/** How long before it says why: a model loading, another chat, or a long read. */
const EXPLAIN_AFTER_S = 8;

/**
 * Why a reply is slow to start, in a sentence. `loaded` is null when Ollama can't say;
 * `otherChats` counts the other chats Alfred is still writing in.
 */
export function waitReason(
  name: string,
  loaded: string[] | null | undefined,
  modelId: string | undefined,
  otherChats: number,
): string {
  if (otherChats > 0) {
    const where = otherChats === 1 ? "another chat" : `${otherChats} other chats`;
    return `Ollama is still writing in ${where}, which can hold this reply up.`;
  }
  if (loaded && modelId && !loaded.includes(modelId)) {
    return `${name} is loading into memory first, which can take a minute.`;
  }
  if (loaded && modelId) {
    return `${name} is loaded and reading the conversation. A long chat, attachments or many tools take longer.`;
  }
  return "A model that hasn't been used for a while loads into memory first, which can take a minute.";
}

/**
 * Stands in for a reply that has nothing to show yet: a dot, and after a few seconds which
 * model it's waiting for and how long it has been.
 */
export function Waiting() {
  const empty = useAuiState((s) => s.message.parts.length === 0);
  const chatId = useAuiState((s) => s.threadListItem.remoteId);
  const model = useCurrentModel();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, []);

  const explain = empty && seconds >= EXPLAIN_AFTER_S;
  const loaded = useQuery({
    queryKey: ["models", "loaded"],
    queryFn: () => api<{ loaded: string[] | null }>("/api/models/loaded"),
    enabled: explain,
    refetchInterval: 5000,
  });
  const { data: running = [] } = useRunningChats();
  const otherChats = running.filter((id) => id !== chatId).length;

  const dot = (
    <span aria-hidden className="animate-pulse font-sans motion-reduce:animate-none">
      {"●"}
    </span>
  );
  if (!empty || seconds < SAY_AFTER_S) {
    return (
      <span
        role="status"
        data-slot="aui_assistant-message-indicator"
        aria-label="Alfred is working"
      >
        {dot}
      </span>
    );
  }
  return (
    <div role="status" className="text-muted-foreground text-sm">
      <p className="flex items-center gap-2">
        {dot}
        <span>
          Waiting for {model?.name ?? "the model"} to answer, {seconds} s
        </span>
      </p>
      {explain && (
        <p className="mt-1 ps-5">
          {waitReason(model?.name ?? "The model", loaded.data?.loaded, model?.id, otherChats)}
        </p>
      )}
    </div>
  );
}
