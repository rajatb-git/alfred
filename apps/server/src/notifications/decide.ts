import type { NotificationSource } from "@alfred/shared";
import { generateText } from "ai";
import { z } from "zod";
import { createChatModel, resolveDefaultModelId } from "../models/registry";
import type { Note } from "./read";

export type Decision = {
  action: "drop" | "send" | "rewrite";
  title?: string;
  message?: string;
  reason: string;
};

const answerSchema = z.object({
  action: z.enum(["drop", "send", "rewrite"]),
  title: z.string().optional(),
  message: z.string().optional(),
  reason: z.string().min(1),
});

const UNREADABLE = "Alfred couldn't read its decision, so it sent this as it came.";

const SYSTEM = `You sort notifications for one person, deciding which reach their phone.
Follow their rules for this source, and use your own judgement where the rules don't say.
When the rules don't cover it, what matters is: safety and security, money at risk, and anything that can't wait.
Answer with one JSON object and nothing else:
{"action": "drop" | "send" | "rewrite", "title": "...", "message": "...", "reason": "..."}
- drop: it doesn't matter to them now.
- send: it matters, and reads well as it is.
- rewrite: it matters; give a clearer, shorter title and message.
"reason" is one short sentence saying why.`;

/** Asks the default model whether a notification matters. When in doubt, it goes out as it came. */
export async function decide(
  note: Note,
  source: NotificationSource,
  timezone: string,
): Promise<Decision> {
  const modelId = await resolveDefaultModelId();
  if (!modelId) {
    return {
      action: "send",
      reason: "No model was available to decide, so Alfred sent this as it came.",
    };
  }
  const now = new Date().toLocaleString("en-US", {
    timeZone: timezone,
    weekday: "long",
    hour: "numeric",
    minute: "2-digit",
  });
  let text: string;
  try {
    ({ text } = await generateText({
      model: createChatModel(modelId),
      system: SYSTEM,
      prompt: `Source: ${source.name}
Their rules: ${source.rules.trim() || "None given; use your judgement."}
Their local time: ${now}

Notification:
Title: ${note.title || "(none)"}
Message: ${note.message || "(none)"}`,
      maxOutputTokens: 1500,
      providerOptions: { ollama: { think: false } },
      abortSignal: AbortSignal.timeout(60_000),
    }));
  } catch (error) {
    const timedOut =
      error instanceof Error && /abort|timeout/i.test(`${error.name} ${error.message}`);
    return {
      action: "send",
      reason: timedOut
        ? "The model took over a minute to decide, so Alfred sent this as it came."
        : "The model couldn't be reached, so Alfred sent this as it came.",
    };
  }
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  try {
    const answer = answerSchema.parse(JSON.parse(json));
    if (answer.action === "rewrite" && !answer.message?.trim()) {
      return { action: "send", reason: UNREADABLE };
    }
    return answer;
  } catch {
    return { action: "send", reason: UNREADABLE };
  }
}
