import { generateText } from "ai";
import { createChatModel } from "../models/registry";

type LooseMessage = {
  role?: string;
  content?: unknown;
  parts?: { type?: string; text?: string }[];
};

function textOf(message: LooseMessage): string {
  if (Array.isArray(message.parts)) {
    return message.parts.map((part) => (part.type === "text" ? (part.text ?? "") : "")).join(" ");
  }
  if (Array.isArray(message.content)) {
    return (message.content as { type?: string; text?: string }[])
      .map((part) => (part.type === "text" ? (part.text ?? "") : ""))
      .join(" ");
  }
  return typeof message.content === "string" ? message.content : "";
}

/** Strips reasoning, quotes and trailing punctuation, and keeps at most six words. */
export function cleanTitle(raw: string): string {
  const withoutThinking = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/<\/?think>/gi, "");
  const firstLine =
    withoutThinking
      .trim()
      .split("\n")
      .find((line) => line.trim()) ?? "";
  const words = firstLine
    .replace(/^(title|topic)\s*:\s*/i, "")
    // Quotes and markdown go; an apostrophe inside a word stays, as in "What's new".
    .replace(/["“”`*#]/g, "")
    .replace(/^['‘’]+|['‘’]+$/g, "")
    .replace(/[.!?:;,]+$/, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);
  return words.join(" ");
}

export function fallbackTitle(messages: LooseMessage[]): string {
  const first = messages.find((message) => message.role === "user");
  const text = first ? textOf(first).trim().replace(/\s+/g, " ") : "";
  if (!text) return "New chat";
  return text.length > 48 ? `${text.slice(0, 47)}…` : text;
}

/**
 * A title for the chat, made to differ from `taken`, the titles other chats already have. One
 * that matches another chat's anyway gives way to the first message.
 */
export async function generateTitle(
  messages: LooseMessage[],
  modelId: string,
  taken: string[] = [],
): Promise<string> {
  const transcript = messages
    .slice(0, 4)
    .map((message) => `${message.role}: ${textOf(message).slice(0, 600)}`)
    .join("\n");
  const others = taken.length
    ? `\n\nOther chats are already called: ${taken.slice(0, 30).join("; ")}. Pick a title none of them has.`
    : "";
  try {
    const { text } = await generateText({
      model: createChatModel(modelId),
      system:
        "You write short titles for chat conversations. Name the particular subject, with the people, places or things the conversation mentions, not the kind of request. Use only words about what was said. Reply with only the title: 2 to 6 words, no quotes, no punctuation at the end.",
      prompt: `Conversation:\n${transcript}${others}\n\nTitle:`,
      maxOutputTokens: 400,
      providerOptions: { ollama: { think: false } },
      abortSignal: AbortSignal.timeout(60_000),
    });
    const title = cleanTitle(text);
    const clash = taken.some((other) => other.toLowerCase() === title.toLowerCase());
    return title && !clash ? title : fallbackTitle(messages);
  } catch {
    return fallbackTitle(messages);
  }
}
