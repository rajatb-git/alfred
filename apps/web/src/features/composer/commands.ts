import {
  type GoogleAccountRecord,
  type HomeAssistantRecord,
  RESEARCH_PROMPT,
} from "@alfred/shared";

/**
 * What picking a command does: put a message in the box for the owner to finish or send, or open
 * a new chat. Nothing sends on its own, so a shortcut picked by mistake costs nothing.
 */
export type CommandRun = { kind: "fill"; text: string } | { kind: "new-chat" };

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
  home: Pick<HomeAssistantRecord, "name"> | null;
  /** Whether the open chat has messages to summarize. */
  hasMessages: boolean;
};

/** The `/` commands that make sense with what's connected right now, in menu order. */
export function slashCommands(ctx: CommandContext): SlashCommand[] {
  const google = ctx.accounts.length > 0;
  const list: SlashCommand[] = [
    {
      id: "research",
      label: "/research",
      description: "Look into something across the web, with sources",
      icon: "research",
      run: { kind: "fill", text: RESEARCH_PROMPT },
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
          kind: "fill",
          text: "Go through my unread email and tell me what needs me, most urgent first.",
        },
      },
      {
        id: "schedule",
        label: "/schedule",
        description: "Today and tomorrow on your calendar, and the gaps",
        icon: "calendar",
        run: {
          kind: "fill",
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
  if (ctx.home) {
    list.push({
      id: "home",
      label: "/home",
      description: "What's on, open or unlocked at home",
      icon: "home",
      run: {
        kind: "fill",
        text: "How's the house right now? Anything left on, open or unlocked?",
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
        kind: "fill",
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
