import { AssistantChatTransport, useChatRuntime } from "@assistant-ui/ai-sdk";
import {
  AssistantRuntimeProvider,
  AuiConfig,
  Tools,
  useRemoteThreadListRuntime,
  WebSpeechDictationAdapter,
  WebSpeechSynthesisAdapter,
} from "@assistant-ui/react";
import { lastAssistantMessageIsCompleteWithApprovalResponses } from "ai";
import { type ReactNode, useMemo } from "react";
import { alfredToolkit } from "@/features/tools/toolkit";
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
  });
}

export function AlfredRuntimeProvider({ children }: { children: ReactNode }) {
  const runtime = useRemoteThreadListRuntime({
    runtimeHook: useAlfredChatRuntime,
    adapter: threadListAdapter,
  });
  const config = AuiConfig({ tools: Tools({ toolkit: alfredToolkit }) });
  return (
    <AssistantRuntimeProvider runtime={runtime} config={config}>
      {children}
    </AssistantRuntimeProvider>
  );
}
