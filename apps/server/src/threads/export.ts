import type { AlfredMessageMetadata, ThreadRecord } from "@alfred/shared";
import { VERSION } from "../app";
import { all } from "../db/client";
import { localStamp } from "../lib/zoned-time";
import { listServers } from "../mcp/store";
import { resolveDefaultModelId } from "../models/registry";
import type { Services } from "../services";

const startedAt = Date.now();
/** A web page or a long mailbox can be far more than anyone reads. */
const MOST_CHARS = 20_000;

type Part = {
  type: string;
  text?: string;
  toolCallId?: string;
  toolName?: string;
  state?: string;
  approval?: { approved?: boolean; reason?: string };
  input?: unknown;
  rawInput?: unknown;
  output?: unknown;
  errorText?: string;
};
type Row = { id: string; parent_id: string | null; content: string; created_at: string };

/** Something as it is, in a block that nothing inside it can close. */
function block(value: unknown): string {
  let text = typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "nothing");
  // Pictures and files are kept as text that says nothing here.
  text = text.replace(
    /[A-Za-z0-9+/_-]{1000,}={0,2}/g,
    (data) => `[${data.length} characters of data]`,
  );
  if (text.length > MOST_CHARS) {
    text = `${text.slice(0, MOST_CHARS)}\n[cut here: ${text.length - MOST_CHARS} more characters]`;
  }
  const ticks = Math.max(2, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = "`".repeat(ticks + 1);
  return `${fence}\n${text}\n${fence}`;
}

function describePart(part: Part): string {
  if (part.type === "step-start") return "";
  if (part.type === "text") return part.text?.trim() ? block(part.text) : "(empty text)";
  if (part.type === "reasoning") return `**Thinking**\n\n${block(part.text ?? "")}`;
  if (!part.type.startsWith("tool-") && part.type !== "dynamic-tool") {
    return `**${part.type}**\n\n${block(part)}`;
  }
  const { approval, input = part.rawInput, output, errorText } = part;
  let answer = "";
  if (approval) {
    answer = approval.approved === undefined ? ", not answered" : ", approved";
    if (approval.approved === false) answer = `, declined: ${approval.reason ?? "no note"}`;
  }
  return [
    `**Tool ${part.toolName ?? part.type.slice("tool-".length)}** (${part.state}${answer}, ${part.toolCallId})`,
    `Asked with:\n\n${block(input)}`,
    output !== undefined && `Gave back:\n\n${block(output)}`,
    errorText && `Error:\n\n${block(errorText)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** A whole chat with every tool call, timing and error in it, to find out what went wrong. */
export async function exportThread(
  s: Services,
  thread: ThreadRecord,
  timezone: string,
): Promise<string> {
  const at = (time: string | number) => localStamp(time, timezone);
  const rows = await all<Row>(
    s.db,
    "SELECT id, parent_id, content, created_at FROM messages WHERE thread_id = ? ORDER BY created_at, rowid",
    [thread.id],
  );
  const errors = await all<{ at: string; error: string }>(
    s.db,
    "SELECT at, error FROM chat_errors WHERE thread_id = ? ORDER BY at",
    [thread.id],
  );
  const servers = (await listServers(s.db)).map((server) => {
    const rules = Object.entries(server.toolOverrides).map(([tool, rule]) => `${tool} ${rule}`);
    return `${server.name} (mcp:${server.id}, ${server.enabled ? "on" : "off"}, asks: ${server.approval}${rules.length ? `, but ${rules.join(", ")}` : ""})`;
  });

  const messages = rows.map((row, i) => {
    const {
      role,
      parts = [],
      metadata,
    } = JSON.parse(row.content) as {
      role: string;
      parts?: Part[];
      metadata?: AlfredMessageMetadata;
    };
    const meta = metadata ?? {};
    const { contextTokens, contextLength } = meta;
    const facts = [
      `Id ${row.id}, after ${row.parent_id ?? "nothing"}`,
      meta.modelId && `Model ${meta.modelId}, Think ${meta.think ? "on" : "off"}`,
      meta.durationMs &&
        `Took ${(meta.durationMs / 1000).toFixed(1)} s, first word after ${((meta.firstTokenMs ?? 0) / 1000).toFixed(1)} s`,
      contextTokens &&
        contextLength &&
        `Context ${contextTokens} of ${contextLength} tokens (${Math.round((contextTokens / contextLength) * 100)}%)`,
      meta.usage && `Tokens in ${meta.usage.inputTokens}, out ${meta.usage.outputTokens}`,
      meta.finishReason && `Ended because: ${meta.finishReason}`,
      meta.stopped && "Stopped before it finished",
      meta.toolsets && `Tools on: ${meta.toolsets.join(", ") || "none"}`,
    ].filter(Boolean);
    return [
      `## ${i + 1}. ${role === "user" ? "You" : "Alfred"}, ${at(row.created_at)}`,
      facts.map((fact) => `- ${fact}`).join("\n"),
      ...parts.map(describePart),
    ]
      .filter(Boolean)
      .join("\n\n");
  });

  return `${[
    `# ${thread.title ?? "New chat"}`,
    "This has everything in the chat, including what Alfred's tools read, such as emails, files and account figures. Look through it before you share it.",
    [
      `- Exported ${at(Date.now())} (${timezone})`,
      `- Chat ${thread.id}, started ${at(thread.createdAt)}`,
      `- Alfred ${VERSION}, build ${process.env.ALFRED_BUILD ?? "unknown"}, running since ${at(startedAt)}, Node ${process.version}`,
      `- Default model ${(await resolveDefaultModelId().catch(() => null)) ?? "none"}, context set to ${s.config.ollamaNumCtx} tokens`,
      `- Connected servers: ${servers.join("; ") || "none"}`,
    ].join("\n"),
    ...messages,
    "## Errors",
    errors.map(({ at: time, error }) => `${at(time)}\n\n${block(error)}`).join("\n\n") ||
      "None were recorded.",
  ].join("\n\n")}\n`;
}
