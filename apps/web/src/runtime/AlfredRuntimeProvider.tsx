import { AssistantChatTransport, useChatRuntime } from "@assistant-ui/ai-sdk";
import {
  AssistantRuntimeProvider,
  AuiConfig,
  Suggestions,
  Tools,
  useRemoteThreadListRuntime,
  WebSpeechDictationAdapter,
} from "@assistant-ui/react";
import { isToolUIPart, type UIMessage } from "ai";
import { type ReactNode, useMemo } from "react";
import { useChatAddress } from "@/features/chats/address";
import { NOT_SENT, stopReply } from "@/features/chats/running";
import { forgetUnsent, keepUnsent } from "@/features/composer/drafts";
import { useHomeAssistant } from "@/features/connections/queries";
import { useGoogleAccounts } from "@/features/tools/google/parts";
import { alfredToolkit } from "@/features/tools/toolkit";
import { welcomeSuggestions } from "@/features/welcome/suggestions";
import { SESSION_ENDED_EVENT } from "@/lib/api";
import { queryClient, queryKeys } from "@/lib/query";
import { chatRequestExtras } from "@/stores/chat-settings";
import { AlfredAttachmentAdapter } from "./attachment-adapter";
import { createFeedbackAdapter } from "./feedback-adapter";
import { AlfredSpeechAdapter } from "./speech-adapter";
import { threadListAdapter } from "./thread-list-adapter";

const supportsDictation = () =>
  typeof window !== "undefined" &&
  ("SpeechRecognition" in window || "webkitSpeechRecognition" in window);

const supportsSpeech = () => typeof window !== "undefined" && "speechSynthesis" in window;

/**
 * Sends a message. The server keeps writing a reply when the page goes away, so a reload doesn't
 * lose it. Pressing stop is different: when the request is cancelled, this tells the server to stop
 * too. What didn't get there is kept as unsent text, for when this page is closed.
 */
const sendMessage: typeof fetch = async (input, init) => {
  const { id: chatId, messages = [] } = JSON.parse(String(init?.body)) as {
    id: string;
    messages?: UIMessage[];
  };
  init?.signal?.addEventListener("abort", () => void stopReply(chatId), { once: true });
  const last = messages.at(-1);
  const text =
    last?.role === "user" ? last.parts.map((p) => (p.type === "text" ? p.text : "")) : [];
  let response: Response;
  try {
    response = await fetch(input, init);
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    keepUnsent(chatId, text.join(""));
    // Nothing is being written for it, whatever was the last thing heard.
    queryClient.setQueryData<string[]>(queryKeys.running, (ids) =>
      ids?.filter((id) => id !== chatId),
    );
    throw new Error(NOT_SENT);
  }
  if (response.status === 401) {
    keepUnsent(chatId, text.join(""));
    window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
  } else forgetUnsent(chatId, text.join(""));
  if (response.ok) return response;
  // The chat shows an error's text as it comes, so not as JSON.
  const { error } = (await response.json().catch(() => ({}))) as { error?: string };
  return new Response(
    error ?? `Alfred couldn't take this message (${response.status}). Try again.`,
    {
      status: response.status,
    },
  );
};

/**
 * Sends the owner's answer as soon as no card waits for one. The AI SDK's own check also waits for
 * calls with no card yet, but of several actions the next only asks once this one is answered.
 */
function isAnswered({ messages }: { messages: UIMessage[] }): boolean {
  const last = messages.at(-1);
  if (last?.role !== "assistant") return false;
  const lastStep = last.parts.slice(last.parts.findLastIndex((p) => p.type === "step-start") + 1);
  const states = lastStep.filter(isToolUIPart).map((part) => part.state);
  return states.includes("approval-responded") && !states.includes("approval-requested");
}

function useAlfredChatRuntime() {
  const transport = useMemo(
    () =>
      new AssistantChatTransport({
        api: "/api/chat",
        credentials: "same-origin",
        body: () => chatRequestExtras(),
        fetch: sendMessage,
      }),
    [],
  );
  const adapters = useMemo(
    () => ({
      attachments: new AlfredAttachmentAdapter(),
      speech: supportsSpeech() ? new AlfredSpeechAdapter() : undefined,
      dictation: supportsDictation() ? new WebSpeechDictationAdapter() : undefined,
      feedback: createFeedbackAdapter(() => undefined),
    }),
    [],
  );
  return useChatRuntime({
    transport,
    adapters,
    sendAutomaticallyWhen: isAnswered,
    // A message sent while Alfred is answering waits, then goes when the answer ends.
    unstable_enableMessageQueue: true,
  });
}

export function AlfredRuntimeProvider({ children }: { children: ReactNode }) {
  const address = useChatAddress();
  const runtime = useRemoteThreadListRuntime({
    runtimeHook: useAlfredChatRuntime,
    adapter: threadListAdapter,
    threadId: address.threadId,
    onThreadIdChange: address.onThreadIdChange,
  });
  const { data: accounts = [] } = useGoogleAccounts();
  const { data: home } = useHomeAssistant();
  // Recomputed on render, so a chat opened in the evening offers evening things.
  const suggestions = welcomeSuggestions({ accounts, home: Boolean(home) });
  const config = AuiConfig({
    tools: Tools({ toolkit: alfredToolkit }),
    suggestions: Suggestions(suggestions),
  });
  return (
    <AssistantRuntimeProvider runtime={runtime} config={config}>
      {children}
    </AssistantRuntimeProvider>
  );
}
