import { AssistantChatTransport, useChatRuntime } from "@assistant-ui/ai-sdk";
import {
  AssistantRuntimeProvider,
  AuiConfig,
  Suggestions,
  Tools,
  useRemoteThreadListRuntime,
  WebSpeechDictationAdapter,
  WebSpeechSynthesisAdapter,
} from "@assistant-ui/react";
import { lastAssistantMessageIsCompleteWithApprovalResponses } from "ai";
import { type ReactNode, useMemo } from "react";
import { useHomeAssistant } from "@/features/connections/queries";
import { useGoogleAccounts } from "@/features/tools/google/parts";
import { alfredToolkit } from "@/features/tools/toolkit";
import { welcomeSuggestions } from "@/features/welcome/suggestions";
import { chatRequestExtras } from "@/stores/chat-settings";
import { AlfredAttachmentAdapter } from "./attachment-adapter";
import { createFeedbackAdapter } from "./feedback-adapter";
import { threadListAdapter } from "./thread-list-adapter";

const supportsDictation = () =>
  typeof window !== "undefined" &&
  ("SpeechRecognition" in window || "webkitSpeechRecognition" in window);

const supportsSpeech = () => typeof window !== "undefined" && "speechSynthesis" in window;

function useAlfredChatRuntime() {
  const transport = useMemo(
    () =>
      new AssistantChatTransport({
        api: "/api/chat",
        credentials: "same-origin",
        body: () => chatRequestExtras(),
      }),
    [],
  );
  const adapters = useMemo(
    () => ({
      attachments: new AlfredAttachmentAdapter(),
      speech: supportsSpeech() ? new WebSpeechSynthesisAdapter() : undefined,
      dictation: supportsDictation() ? new WebSpeechDictationAdapter() : undefined,
      feedback: createFeedbackAdapter(() => undefined),
    }),
    [],
  );
  return useChatRuntime({
    transport,
    adapters,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    // A message sent while Alfred is answering waits, then goes when the answer ends.
    unstable_enableMessageQueue: true,
  });
}

export function AlfredRuntimeProvider({ children }: { children: ReactNode }) {
  const runtime = useRemoteThreadListRuntime({
    runtimeHook: useAlfredChatRuntime,
    adapter: threadListAdapter,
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
