import type { CalendarEventsResult, CalendarEventView } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { CalendarDaysIcon, MapPinIcon, RepeatIcon, VideoIcon } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Quoted, Reveal, staggerItem, ToolRow } from "../web/parts";
import {
  calendarEventUrl,
  dayLabel,
  daysFromToday,
  eventSpan,
  localDate,
  type Span,
  timeOf,
  weekdayOf,
} from "./format";
import { AccountErrors, AccountTag, useAccountTone } from "./parts";

type Args = { timeMin?: string; timeMax?: string; query?: string };

/** "today", "tomorrow" or "Wed 23 Dec", for the middle of a sentence. */
const dayWords = (date: Date) => {
  const label = dayLabel(date);
  return /^(Today|Tomorrow|Yesterday)$/.test(label) ? label.toLowerCase() : label;
};

/** The days a search covered: "for today", "from today to Sun 27 Dec". */
export function rangeWords(timeMin: string, timeMax: string): string {
  const from = new Date(timeMin);
  const to = new Date(new Date(timeMax).getTime() - 1);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return "";
  if (daysFromToday(to, from) === 0) return `for ${dayWords(from)}`;
  return `from ${dayWords(from)} to ${dayWords(to)}`;
}

const RESPONSES: Record<string, { label: string; className: string }> = {
  needsAction: { label: "Not answered", className: "border-brass/50 text-brass" },
  tentative: { label: "Maybe", className: "border-border text-muted-foreground" },
  declined: { label: "Declined", className: "border-border text-muted-foreground" },
};

/** The left column of an agenda row: when it starts and ends, or that it's all day. */
function Times({ span }: { span: Span }) {
  if (span.allDay) return <span className="text-muted-foreground">All day</span>;
  const sameDay = daysFromToday(span.end, span.start) === 0;
  return (
    <>
      <span className="text-foreground">{timeOf(span.start)}</span>
      <span className="text-muted-foreground block">
        {sameDay ? timeOf(span.end) : `${weekdayOf(span.end)} ${timeOf(span.end)}`}
      </span>
    </>
  );
}

function EventRow({ event, index, now }: { event: CalendarEventView; index: number; now: number }) {
  const span = eventSpan(event);
  const tone = useAccountTone()(event.account);
  const endMs = span.allDay ? span.end.getTime() + 86_400_000 : span.end.getTime();
  const past = endMs <= now;
  const happening = !past && span.start.getTime() <= now;
  const response = event.myResponse ? RESPONSES[event.myResponse] : undefined;
  const href = calendarEventUrl(event.htmlLink, event.account);
  const multiDay = span.allDay && daysFromToday(span.end, span.start) > 0;
  const Wrapper = href ? "a" : "div";

  return (
    <motion.li {...staggerItem(index)} className={cn(past && "opacity-55")}>
      <Wrapper
        {...(href ? { href, target: "_blank", rel: "noopener noreferrer" } : {})}
        className="hover:bg-accent/60 group/event -mx-2 grid grid-cols-[3.25rem_3px_1fr] gap-x-3 rounded-lg px-2 py-1.5 transition-colors"
      >
        <span className="pt-px text-xs tabular-nums leading-5">
          <Times span={span} />
        </span>
        <span
          aria-hidden
          className="my-0.5 rounded-full"
          style={{ background: event.color ?? tone.color }}
        />
        <span className="min-w-0">
          <span className="flex min-w-0 items-baseline gap-2">
            <span
              className={cn(
                "text-foreground group-hover/event:text-brass min-w-0 truncate text-sm font-medium transition-colors",
                event.myResponse === "declined" && "line-through decoration-1",
              )}
            >
              {event.title}
            </span>
            {event.recurring && (
              <RepeatIcon aria-label="Repeats" className="text-muted-foreground size-3 shrink-0" />
            )}
            {happening && (
              <span className="bg-verdigris/15 text-verdigris shrink-0 rounded-full px-1.5 text-[11px] leading-4">
                Now
              </span>
            )}
            {response && (
              <span
                className={cn(
                  "shrink-0 rounded-full border px-1.5 text-[11px] leading-4",
                  response.className,
                )}
              >
                {response.label}
              </span>
            )}
            <AccountTag account={event.account} className="ms-auto shrink-0 ps-2" />
          </span>
          {(event.location || event.meetLink || multiDay || event.organizer) && (
            <span className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-3 text-xs">
              {multiDay && <span>Until {dayLabel(span.end)}</span>}
              {event.meetLink && (
                <span className="inline-flex items-center gap-1">
                  <VideoIcon className="size-3" /> Meet
                </span>
              )}
              {event.location && (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <MapPinIcon className="size-3 shrink-0" />
                  <span className="truncate">{event.location}</span>
                </span>
              )}
              {event.organizer && event.myResponse && <span>From {event.organizer}</span>}
            </span>
          )}
        </span>
      </Wrapper>
    </motion.li>
  );
}

/** Events in day order, each day under its own heading. */
function groupByDay(events: CalendarEventView[]) {
  const days = new Map<string, { date: Date; events: CalendarEventView[] }>();
  for (const event of events) {
    const start = event.allDay ? localDate(event.startIso) : new Date(event.startIso);
    const key = `${start.getFullYear()}-${start.getMonth()}-${start.getDate()}`;
    const day = days.get(key) ?? {
      date: new Date(start.getFullYear(), start.getMonth(), start.getDate()),
      events: [],
    };
    day.events.push(event);
    days.set(key, day);
  }
  const startOf = (e: CalendarEventView) =>
    e.allDay ? localDate(e.startIso).getTime() - 1 : new Date(e.startIso).getTime();
  return [...days.values()]
    .sort((a, b) => a.date.getTime() - b.date.getTime())
    .map((day) => ({ ...day, events: day.events.sort((a, b) => startOf(a) - startOf(b)) }));
}

export const EventListCard: ToolCallMessagePartComponent<Args, CalendarEventsResult> = ({
  args,
  result,
  status,
}) => {
  const [open, setOpen] = useState(true);

  if (!result) {
    const stopped = status.type === "incomplete";
    return (
      <div className="my-1">
        <ToolRow
          icon={<CalendarDaysIcon />}
          busy={!stopped}
          open={false}
          onToggle={() => {}}
          disabled
        >
          {stopped ? "Stopped checking the calendar" : "Checking the calendar"}
          {args?.query && (
            <>
              {" "}
              for <Quoted>{args.query}</Quoted>
            </>
          )}
        </ToolRow>
      </div>
    );
  }

  if (result.error) {
    return (
      <div className="my-1">
        <ToolRow icon={<CalendarDaysIcon />} open={false} onToggle={() => {}} disabled>
          <span className="text-rose">Couldn't read the calendar: {result.error}</span>
        </ToolRow>
      </div>
    );
  }

  const days = groupByDay(result.events);
  const now = Date.now();
  let index = 0;
  return (
    <div className="my-1">
      <ToolRow
        icon={<CalendarDaysIcon />}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        disabled={!result.events.length && !result.errors?.length}
        trailing={
          <span className="tabular-nums">
            {result.events.length === 1 ? "1 event" : `${result.events.length} events`}
          </span>
        }
      >
        {args?.query ? (
          <>
            Searched the calendar for <Quoted>{args.query}</Quoted>
          </>
        ) : (
          `Checked the calendar ${rangeWords(result.timeMin, result.timeMax)}`
        )}
      </ToolRow>
      <Reveal open={open}>
        <div className="border-border ms-2 mt-1 mb-2 space-y-2.5 border-s ps-4">
          {days.map((day) => (
            <section key={day.date.getTime()} aria-label={dayLabel(day.date)}>
              <h4
                className={cn(
                  "mb-0.5 text-xs font-medium",
                  daysFromToday(day.date) === 0 ? "text-brass" : "text-muted-foreground",
                )}
              >
                {dayLabel(day.date)}
              </h4>
              <ol className="space-y-px">
                {day.events.map((event) => (
                  <EventRow
                    key={`${event.account}:${event.calendarId}:${event.id}`}
                    event={event}
                    index={index++}
                    now={now}
                  />
                ))}
              </ol>
            </section>
          ))}
          {!days.length && <p className="text-muted-foreground py-1 text-sm">Nothing on.</p>}
          <AccountErrors errors={result.errors} />
        </div>
      </Reveal>
    </div>
  );
};
