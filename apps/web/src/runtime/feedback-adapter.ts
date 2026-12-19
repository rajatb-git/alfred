import type { FeedbackAdapter } from "@assistant-ui/react";
import { toast } from "sonner";
import { api, jsonBody } from "@/lib/api";

export const createFeedbackAdapter = (getThreadId: () => string | undefined): FeedbackAdapter => ({
  submit({ message, type }) {
    api(
      "/api/feedback",
      jsonBody({
        messageId: message.id,
        threadId: getThreadId(),
        rating: type === "positive" ? "up" : "down",
      }),
    ).then(
      () => toast.success(type === "positive" ? "Thanks, noted." : "Noted. Alfred will do better."),
      () => toast.error("Couldn't save your feedback. Try again in a moment."),
    );
  },
});
