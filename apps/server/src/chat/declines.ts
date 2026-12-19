import type { UIMessage } from "ai";
import { registerPreparer } from "./prepare";

type ApprovalPart = { state?: string; approval?: { approved?: boolean; reason?: string } };

/**
 * What the model reads when the owner declines a tool call. Left alone it would read the
 * owner's note as if the tool had returned it.
 */
export function declineNote(reason?: string): string {
  const note = reason?.trim();
  return note
    ? `The owner declined this, so it wasn't done. Their note: "${note}"`
    : "The owner declined this, so it wasn't done.";
}

export function explainDeclines(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) => {
    if (message.role !== "assistant") return message;
    let changed = false;
    const parts = message.parts.map((part) => {
      const p = part as ApprovalPart;
      const declined =
        (p.state === "approval-responded" || p.state === "output-denied") &&
        p.approval?.approved === false;
      if (!declined || p.approval?.reason?.startsWith("The owner declined")) return part;
      changed = true;
      return { ...part, approval: { ...p.approval, reason: declineNote(p.approval?.reason) } };
    });
    return changed ? { ...message, parts: parts as UIMessage["parts"] } : message;
  });
}

registerPreparer(explainDeclines);
