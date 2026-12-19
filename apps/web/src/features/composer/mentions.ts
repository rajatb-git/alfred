import type { GoogleAccountRecord, HomeAssistantRecord, McpServerRecord } from "@alfred/shared";
import type { DirectiveFormatter, DirectiveSegment, TriggerItem } from "@assistant-ui/react";

export type MentionItem = TriggerItem & { type: "account" | "home" | "server" };

/** Things the owner can point Alfred at with `@`: Google accounts, Home Assistant and MCP servers. */
export function mentionItems(
  accounts: Pick<GoogleAccountRecord, "id" | "email" | "label">[],
  home: Pick<HomeAssistantRecord, "name"> | null,
  servers: Pick<McpServerRecord, "id" | "name" | "enabled">[],
): MentionItem[] {
  const items: MentionItem[] = accounts.map((a) => ({
    id: a.id,
    type: "account",
    label: a.label?.trim() || a.email,
    description: a.label?.trim() ? a.email : "Google account",
  }));
  if (home)
    items.push({ id: "home", type: "home", label: home.name, description: "Home Assistant" });
  for (const s of servers) {
    if (!s.enabled) continue;
    items.push({ id: s.id, type: "server", label: s.name, description: "Connected server" });
  }
  return items;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Mentions go into the message as plain `@Label` text, which reads naturally to the model:
 * its instructions already name each account and server the same way.
 */
export function mentionFormatter(items: readonly MentionItem[]): DirectiveFormatter {
  // Longest first, so "@Notes upstairs" wins over "@Notes".
  const byLength = [...items].sort((a, b) => b.label.length - a.label.length);
  const pattern = byLength.length
    ? new RegExp(
        `(^|\\s)@(${byLength.map((i) => escapeRegExp(i.label)).join("|")})(?=$|[\\s.,!?;:])`,
        "g",
      )
    : null;
  return {
    serialize: (item) => `@${item.label}`,
    parse(text) {
      if (!pattern) return [{ kind: "text", text }];
      const segments: DirectiveSegment[] = [];
      let last = 0;
      for (const match of text.matchAll(pattern)) {
        const start = (match.index ?? 0) + (match[1]?.length ?? 0);
        const item = byLength.find((i) => i.label === match[2]);
        if (!item) continue;
        if (start > last) segments.push({ kind: "text", text: text.slice(last, start) });
        segments.push({ kind: "mention", type: item.type, label: item.label, id: item.id });
        last = start + 1 + item.label.length;
      }
      if (last < text.length) segments.push({ kind: "text", text: text.slice(last) });
      return segments;
    },
  };
}
