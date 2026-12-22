import type { AlfredMessageMetadata } from "@alfred/shared";

const seconds = (ms: number) =>
  ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`;

const count = (n: number) => new Intl.NumberFormat().format(n);

export type ReplyTiming = {
  /** The short line under a reply, such as "2.4s, 38 tokens/s". */
  summary: string;
  /** Longer facts for the hover card, in reading order. */
  details: { label: string; value: string }[];
};

/** What a finished reply took; nothing while it's running or when the server didn't say. */
export function replyTiming(meta: AlfredMessageMetadata | undefined): ReplyTiming | null {
  if (!meta?.durationMs) return null;
  const output = meta.usage?.outputTokens;
  // Speed counts only the writing, from the first word to the last.
  const writingMs = meta.durationMs - (meta.firstTokenMs ?? 0);
  const speed = output && writingMs > 0 ? Math.round(output / (writingMs / 1000)) : null;
  const summary = [seconds(meta.durationMs), speed ? `${speed} tokens/s` : null]
    .filter(Boolean)
    .join(", ");
  const details: ReplyTiming["details"] = [];
  if (meta.firstTokenMs != null)
    details.push({ label: "First word after", value: seconds(meta.firstTokenMs) });
  details.push({ label: "Whole reply", value: seconds(meta.durationMs) });
  if (meta.usage?.inputTokens != null)
    details.push({ label: "Read", value: `${count(meta.usage.inputTokens)} tokens` });
  if (output != null) details.push({ label: "Wrote", value: `${count(output)} tokens` });
  if (meta.usage?.reasoningTokens)
    details.push({
      label: "Of which thinking",
      value: `${count(meta.usage.reasoningTokens)} tokens`,
    });
  return { summary, details };
}

export type ContextUse = {
  used: number;
  total: number;
  /** 0 to 1. */
  ratio: number;
  level: "fine" | "filling" | "full";
  /** For the meter's label and tooltip. */
  sentence: string;
};

/** How much of the model's context window the conversation fills after a reply. */
export function contextUse(meta: AlfredMessageMetadata | undefined): ContextUse | null {
  const total = meta?.contextLength;
  const used = meta?.contextTokens;
  if (!total || !used) return null;
  const ratio = Math.min(1, used / total);
  const percent = Math.round(ratio * 100);
  const level = ratio >= 0.9 ? "full" : ratio >= 0.7 ? "filling" : "fine";
  const base = `${count(used)} of ${count(total)} tokens of context used (${percent}%)`;
  const sentence =
    level === "full"
      ? `${base}. The start of the chat may drop out, your question with it. Start a new chat, or raise the context size in Settings, Models.`
      : level === "filling"
        ? `${base}. Getting long; a new chat keeps answers sharp.`
        : `${base}.`;
  return { used, total, ratio, level, sentence };
}
