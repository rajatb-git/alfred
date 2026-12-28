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
        {item.topic === "Flight" && item.level !== "good" && (
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => {
              aui
                .composer()
                .setText(
                  `Look at my flight ${item.title}, ${item.when?.toLowerCase()}: its status, both airports and the weather. Should I still take it, or change it?`,
                );
              focusComposerEnd();
            }}
          >
            Ask Alfred whether to change it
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
  const nothing = data?.isChoosing
    ? "Looking at your day"
    : data?.more
      ? "Nothing needs you right now."
      : "There's nothing that needs you today.";
  return (
    <section
      aria-label="What matters today"
      className="glass-strong page-in sticky top-3 z-10 mb-6 rounded-2xl p-4 shadow-lg shadow-black/10"
    >
      {data?.watched.length ? (
        <ul className="space-y-3">
          {data.watched.map((item) => (
            <WatchedItem key={item.id} item={item} />
          ))}
        </ul>
      ) : (
        <p className="text-foreground/90 text-sm leading-relaxed">
          {data ? nothing : error ? "Your day couldn't be looked at." : "Looking at your day"}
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
