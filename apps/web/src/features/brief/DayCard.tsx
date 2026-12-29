import type { Watched, Watching } from "@alfred/shared";
import { useAui } from "@assistant-ui/react";
import { useQuery } from "@tanstack/react-query";
import {
  BellIcon,
  CakeIcon,
  CalendarIcon,
  CloudAlertIcon,
  CreditCardIcon,
  FileTextIcon,
  type LucideIcon,
  LuggageIcon,
  MailIcon,
  PackageIcon,
  PlaneIcon,
  ReceiptTextIcon,
  TrendingUpIcon,
  Undo2Icon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { focusComposerEnd } from "@/features/composer/ComposerPopovers";
import { timeAgo } from "@/features/settings/parts";
import { openBrief, openInPlace } from "@/features/trips/route";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { browserTimezone } from "@/stores/chat-settings";

const TONE = { bad: "text-rose", watch: "text-brass", good: "text-verdigris" };
/** The rest is on the flight's own page. */
const MOST_REASONS = 3;
/** By the part of the day it's from. */
const ICONS: Record<string, LucideIcon> = {
  Flight: PlaneIcon,
  "Weather warning": CloudAlertIcon,
  Calendar: CalendarIcon,
  Travel: LuggageIcon,
  Bills: ReceiptTextIcon,
  Packages: PackageIcon,
  "Waiting for your answer": MailIcon,
  "Last days to return": Undo2Icon,
  "Tax forms": FileTextIcon,
  Portfolio: TrendingUpIcon,
  "On your cards": CreditCardIcon,
  Birthdays: CakeIcon,
};

function WatchedItem({ item }: { item: Watched }) {
  const aui = useAui();
  const Icon = ICONS[item.topic] ?? BellIcon;
  const more = item.reasons.length - MOST_REASONS;
  return (
    <li className="flex gap-3">
      <Icon aria-hidden className={cn("mt-0.5 size-5 shrink-0", TONE[item.level])} />
      <div className="min-w-0 flex-1">
        <p className="text-foreground font-medium">
          <span className="sr-only">{item.topic}: </span>
          {item.url ? (
            <a
              href={item.url}
              className="underline-offset-4 hover:underline"
              {...(item.url.startsWith("/")
                ? { onClick: openInPlace }
                : { target: "_blank", rel: "noopener noreferrer" })}
            >
              {item.title}
            </a>
          ) : (
            item.title
          )}
          {item.when && <span className="text-muted-foreground font-normal"> {item.when}</span>}
        </p>
        {item.says && (
          <p
            className={cn(
              "text-sm leading-relaxed",
              item.level === "good" && item.topic !== "Flight"
                ? "text-foreground/80"
                : TONE[item.level],
            )}
          >
            {item.says}
          </p>
        )}
        {item.reasons.length > 0 && (
          <ul className="text-foreground/80 mt-1 space-y-0.5 text-sm">
            {item.reasons.slice(0, MOST_REASONS).map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
            {more > 0 && <li className="text-muted-foreground">And {more} more on its page</li>}
          </ul>
        )}
        {item.note && <p className="text-muted-foreground mt-1 text-sm">{item.note}</p>}
        {item.ask && (
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => {
              const typed = aui.composer().getState().text;
              aui.composer().setText(typed ? `${typed}\n\n${item.ask}` : item.ask!);
              focusComposerEnd();
            }}
          >
            Ask Alfred what to do
          </Button>
        )}
      </div>
    </li>
  );
}

/** The one or two things that matter most today, floating over a new chat and looked at each minute. */
export function DayCard() {
  const { data, error } = useQuery({
    queryKey: queryKeys.watching,
    queryFn: () =>
      api<Watching>(`/api/watching?${new URLSearchParams({ timezone: browserTimezone() })}`),
    // Alfred is quick with the day's own order, and then chooses what matters most.
    refetchInterval: ({ state }) => (state.data?.isChoosing ? 4_000 : 60_000),
    refetchOnWindowFocus: "always",
  });
  const { problems = [] } = data ?? {};
  let nothing = "There's nothing that needs you today.";
  if (data?.isBlind) nothing = "Connect your mail and calendar, and what matters today shows here.";
  else if (!data || data.isChoosing) nothing = "Looking at your day";
  else if (problems.length) nothing = "Alfred couldn't look at everything just now.";
  else if (data.more) nothing = "Nothing needs you right now.";
  return (
    <section
      aria-label="What matters today"
      // It floats where there's room. On a small screen, such as above a keyboard, it scrolls away,
      // and it never takes more than half, as the message box comes first.
      className="glass-strong page-in scrollbar-thin mb-6 max-h-[50dvh] min-h-20 shrink-0 overflow-y-auto rounded-2xl p-4 shadow-lg shadow-black/10 [@media(min-height:700px)]:sticky [@media(min-height:700px)]:top-3 [@media(min-height:700px)]:z-10"
    >
      {data?.watched.length ? (
        <ul className="space-y-3">
          {data.watched.map((item) => (
            <WatchedItem key={item.id} item={item} />
          ))}
        </ul>
      ) : (
        <p className="text-foreground/90 text-sm leading-relaxed">
          {error && !data ? "Your day couldn't be looked at." : nothing}
        </p>
      )}
      {problems.length > 0 && (
        <p className="text-muted-foreground mt-3 text-sm">
          Couldn't look at: {problems.join(", ").toLowerCase()}.
        </p>
      )}
      <div className="text-muted-foreground mt-3 flex items-baseline justify-between gap-3 text-xs">
        <p>
          {error
            ? "Alfred can't be reached. Trying again in a minute."
            : data && `Checked ${timeAgo(data.checkedAt)}`}
        </p>
        <button
          type="button"
          onClick={openBrief}
          className="text-foreground decoration-brass/60 hover:decoration-brass focus-visible:ring-ring/50 shrink-0 rounded-sm text-sm underline underline-offset-4 outline-none focus-visible:ring-2"
        >
          {data?.more ? `${data.more} more today` : "Your day"}
        </button>
      </div>
    </section>
  );
}
