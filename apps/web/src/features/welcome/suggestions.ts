import type { GoogleAccountRecord, McpServerRecord } from "@alfred/shared";

export type SuggestionIcon = "calendar" | "mail" | "home" | "research" | "photo" | "memory";

export type WelcomeSuggestion = {
  title: string;
  label: string;
  prompt: string;
  /** Plain JSON, since assistant-ui keeps it on the suggestion: an icon, and whether to fill in rather than send. */
  custom: { icon: SuggestionIcon; fill?: boolean };
};

export type SuggestionContext = {
  accounts: Pick<GoogleAccountRecord, "email">[];
  servers: Pick<McpServerRecord, "kind" | "enabled">[];
  date?: Date;
};

/** Up to four starting points for a new chat, chosen from what's connected and the time of day. */
export function welcomeSuggestions(ctx: SuggestionContext): WelcomeSuggestion[] {
  const hour = (ctx.date ?? new Date()).getHours();
  const morning = hour >= 5 && hour < 12;
  const evening = hour >= 18 || hour < 5;
  const google = ctx.accounts.length > 0;
  const home = ctx.servers.some((s) => s.enabled && s.kind === "home-assistant");
  const list: WelcomeSuggestion[] = [];

  if (google) {
    list.push(
      evening
        ? {
            title: "Look at tomorrow",
            label: "meetings, and anything to prepare",
            prompt:
              "What's on my calendar tomorrow, and is there anything I should prepare tonight?",
            custom: { icon: "calendar" },
          }
        : {
            title: morning ? "Plan my day" : "Plan the rest of today",
            label: "from your calendar and inbox",
            prompt: "Look at my calendar and unread email and help me plan the rest of today.",
            custom: { icon: "calendar" },
          },
      {
        title: "Catch up on email",
        label: "what needs a reply from you",
        prompt: "What in my unread email needs a reply from me? Most urgent first.",
        custom: { icon: "mail" },
      },
    );
  }
  if (home) {
    list.push(
      evening
        ? {
            title: "Settle the house for the night",
            label: "what's still on, open or unlocked",
            prompt: "Get the house ready for the night: what's still on, open or unlocked?",
            custom: { icon: "home" },
          }
        : {
            title: "Check the house",
            label: "anything left on or open",
            prompt: "How's the house right now? Anything left on, open or unlocked?",
            custom: { icon: "home" },
          },
    );
  }
  list.push({
    title: "Research a question",
    label: "across the web, with sources",
    prompt: "Research this and cite your sources: ",
    custom: { icon: "research", fill: true },
  });
  if (!google) {
    list.push({
      title: "Look at a photo",
      label: "attach one and ask about it",
      prompt: "What's in this picture? ",
      custom: { icon: "photo", fill: true },
    });
  }
  if (!google && !home) {
    list.push({
      title: "Tell Alfred about yourself",
      label: "so it remembers",
      prompt: "Remember that ",
      custom: { icon: "memory", fill: true },
    });
  }
  return list.slice(0, 4);
}

/** "Alex Morgan" greets as "Alex"; an address alone gives no name. */
export function firstName(name: string | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first && !first.includes("@") ? first : null;
}
