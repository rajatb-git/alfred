import type { UIMessage } from "ai";
import { registerPreparer } from "./prepare";

type ApprovalPart = {
  state?: string;
  errorText?: string;
  approval?: { approved?: boolean; reason?: string };
};

/**
 * What the model reads when the owner declines a tool call. Left alone it would read the
 * owner's note as if the tool had returned it.
 */
function declineNote(reason?: string): string {
  const note = reason?.trim();
  return note
    ? `The owner declined this, so it wasn't done. Their note: "${note}"`
    : "The owner declined this, so it wasn't done.";
}

/** What assistant-ui records when the owner sends a new message instead of pressing a button. */
const MOVED_ON = "User cancelled tool call by sending a new message.";
// Left as it is, models take it for a safeguard that blocks them.
const NOT_ANSWERED =
  "The owner sent a message without pressing a button on this, so it wasn't run. Nothing is blocked. If they still want it, call this again, and tell them to press the button on the card, as a typed yes doesn't count.";

function explainDeclines(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) => {
    if (message.role !== "assistant") return message;
    let changed = false;
    const parts = message.parts.map((part) => {
      const p = part as ApprovalPart;
      if (p.errorText === MOVED_ON) {
        changed = true;
        return { ...part, errorText: NOT_ANSWERED };
      }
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
