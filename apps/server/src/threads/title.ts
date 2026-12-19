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
    .replace(/["'“”‘’`*#]/g, "")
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

export async function generateTitle(messages: LooseMessage[], modelId: string): Promise<string> {
  const transcript = messages
    .slice(0, 4)
    .map((message) => `${message.role}: ${textOf(message).slice(0, 600)}`)
    .join("\n");
  try {
    const { text } = await generateText({
      model: createChatModel(modelId),
      system:
        "You write short titles for chat conversations. Reply with only the title: 2 to 6 words, no quotes, no punctuation at the end.",
      prompt: `Conversation:\n${transcript}\n\nTitle:`,
      maxOutputTokens: 400,
      providerOptions: { ollama: { think: false } },
      abortSignal: AbortSignal.timeout(60_000),
    });
    return cleanTitle(text) || fallbackTitle(messages);
  } catch {
    return fallbackTitle(messages);
  }
}
