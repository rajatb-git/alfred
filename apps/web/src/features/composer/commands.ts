import type { GoogleAccountRecord, McpServerRecord } from "@alfred/shared";

/** What picking a command does: send a message, start one for the owner to finish, or open a new chat. */
export type CommandRun =
  { kind: "send"; text: string } | { kind: "fill"; text: string } | { kind: "new-chat" };

export type CommandIcon =
  "research" | "inbox" | "calendar" | "draft" | "summary" | "home" | "memory" | "new";

export type SlashCommand = {
  id: string;
  label: string;
  description: string;
  icon: CommandIcon;
  run: CommandRun;
};

export type CommandContext = {
  accounts: Pick<GoogleAccountRecord, "email" | "status">[];
  servers: Pick<McpServerRecord, "id" | "name" | "kind" | "enabled">[];
  /** Whether the open chat has messages to summarize. */
  hasMessages: boolean;
};

/** The `/` commands that make sense with what's connected right now, in menu order. */
export function slashCommands(ctx: CommandContext): SlashCommand[] {
  const google = ctx.accounts.length > 0;
  const homes = ctx.servers.filter((s) => s.enabled && s.kind === "home-assistant");
  const list: SlashCommand[] = [
    {
      id: "research",
      label: "/research",
      description: "Look into something across the web, with sources",
      icon: "research",
      run: { kind: "fill", text: "Research this in depth and cite your sources: " },
    },
  ];
  if (google) {
    list.push(
      {
        id: "inbox",
        label: "/inbox",
        description: "Go through unread mail and say what needs you",
        icon: "inbox",
        run: {
          kind: "send",
          text: "Go through my unread email and tell me what needs me, most urgent first.",
        },
      },
      {
        id: "schedule",
        label: "/schedule",
        description: "Today and tomorrow on your calendar, and the gaps",
        icon: "calendar",
        run: {
          kind: "send",
          text: "What's on my calendar today and tomorrow, and when am I free?",
        },
      },
      {
        id: "draft",
        label: "/draft",
        description: "Write an email for you to check before it goes",
        icon: "draft",
        run: { kind: "fill", text: "Draft an email to " },
      },
    );
  }
  for (const home of homes) {
    const which = homes.length > 1 ? ` (${home.name})` : "";
    list.push({
      id: homes.length > 1 ? `home-${home.id}` : "home",
      label: homes.length > 1 ? `/home ${home.name}` : "/home",
      description: `What's on, open or unlocked at home${which}`,
      icon: "home",
      run: {
        kind: "send",
        text:
          homes.length > 1
            ? `How's ${home.name} right now? Anything left on, open or unlocked?`
            : "How's the house right now? Anything left on, open or unlocked?",
      },
    });
  }
  if (ctx.hasMessages) {
    list.push({
      id: "summarize",
      label: "/summarize",
      description: "The conversation so far, in a few lines",
      icon: "summary",
      run: {
        kind: "send",
        text: "Summarize this conversation so far in a few short bullet points.",
      },
    });
  }
  list.push(
    {
      id: "remember",
      label: "/remember",
      description: "Tell Alfred something to keep in mind",
      icon: "memory",
      run: { kind: "fill", text: "Remember that " },
    },
    {
      id: "new",
      label: "/new",
      description: "Start a new chat",
      icon: "new",
      run: { kind: "new-chat" },
    },
  );
  return list;
}

/** A `/` only opens the menu at the very start of a message, so paths and "and/or" stay plain text. */
export function startOfMessageMatcher(text: string, char: string, cursor: number) {
  if (!text.startsWith(char)) return null;
  const query = text.slice(char.length, cursor);
  if (/\s/.test(query)) return null;
  return { query, offset: 0, endOffset: cursor };
}

/** Commands for what follows the `/`: names that start with it, then names containing it, then description words. */
export function filterCommands<T extends Pick<SlashCommand, "id" | "description">>(
  commands: readonly T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...commands];
  const rank = (c: T) => {
    const id = c.id.toLowerCase();
    if (id.startsWith(q)) return 0;
    if (id.includes(q)) return 1;
    if (
      q.length >= 3 &&
      c.description
        .toLowerCase()
        .split(/\W+/)
        .some((w) => w.includes(q))
    )
      return 2;
    return 3;
  };
  return commands
    .map((c, index) => ({ c, index, r: rank(c) }))
    .filter((x) => x.r < 3)
    .sort((a, b) => a.r - b.r || a.index - b.index)
    .map((x) => x.c);
}
