import type { CalendarChangeResult, CalendarEventView } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarCheckIcon,
  CalendarPlusIcon,
  CalendarX2Icon,
  MapPinIcon,
  PencilLineIcon,
  VideoIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import {
  calendarEventUrl,
  eventSpan,
  movedSpan,
  parsePerson,
  type Span,
  spanFromArgs,
  spanLength,
  spanText,
  weekdayOf,
} from "./format";
import {
  AccountTag,
  ActionCard,
  ApprovalBar,
  Done,
  Failed,
  Skipped,
  stateOf,
  useAccountEmail,
  useAccountTone,
} from "./parts";

type EventRef = { eventId?: string; account?: string; calendarId?: string };

type CreateArgs = {
  summary?: string;
  start?: string;
  end?: string;
  durationMinutes?: number;
  description?: string;
  location?: string;
  attendees?: string[];
  addMeet?: boolean;
  notifyAttendees?: boolean;
  account?: string;
};

type UpdateArgs = EventRef & Omit<CreateArgs, "durationMinutes" | "account">;

const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "short" });

/** The event as it stands in Google, so a change can show what it changes. */
function useEvent(ref: EventRef | undefined, enabled: boolean) {
  const params = new URLSearchParams({
    eventId: ref?.eventId ?? "",
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    ...(ref?.account ? { account: ref.account } : {}),
    ...(ref?.calendarId ? { calendarId: ref.calendarId } : {}),
  });
  return useQuery({
    queryKey: [...queryKeys.google, "event", ref?.eventId, ref?.account, ref?.calendarId],
    queryFn: () => api<CalendarEventView>(`/api/google/event?${params}`),
    enabled: enabled && Boolean(ref?.eventId),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** The tear-off date on the left of a ticket, in the calendar's colour. */
function DateBlock({ date, color }: { date: Date; color: string }) {
  return (
    <div className="border-border bg-background/40 flex w-14 shrink-0 flex-col items-center self-start overflow-hidden rounded-xl border text-center">
      <span aria-hidden className="h-1 w-full" style={{ background: color }} />
      <span className="text-muted-foreground mt-1.5 text-[11px] leading-none">
        {weekdayOf(date)}
      </span>
      <span className="font-display text-foreground mt-0.5 text-[1.9rem] leading-none font-medium lining-nums tabular-nums">
        {date.getDate()}
      </span>
      <span className="text-muted-foreground mt-0.5 mb-1.5 text-[11px] leading-none">
        {monthFormat.format(date)}
      </span>
    </div>
  );
}

/** What it was, under what it becomes. */
function Was({ children }: { children: ReactNode }) {
  return (
    <span className="text-muted-foreground block text-xs line-through decoration-1">
      was {children}
    </span>
  );
}

type Guest = { email: string; name?: string; change?: "added" | "removed" };

function Guests({ guests }: { guests: Guest[] }) {
  if (!guests.length) return null;
  return (
    <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
      {guests.map((g) => (
        <span
          key={g.email}
          title={g.email}
          className={cn(
            g.change === "added" && "text-verdigris",
            g.change === "removed" && "text-muted-foreground line-through",
            !g.change && "text-foreground/80",
          )}
        >
          {g.change === "added" && "Adding "}
          {g.name ?? g.email}
        </span>
      ))}
    </p>
  );
}

function Ticket({
  span,
  title,
  before,
  location,
  meet,
  guests = [],
  description,
  color,
  gone,
}: {
  span?: Span;
  title?: string;
  before?: { title?: string; span?: Span; location?: string };
  location?: string;
  meet?: boolean;
  guests?: Guest[];
  description?: string;
  color: string;
  gone?: boolean;
}) {
  return (
    <div className={cn("mt-2 flex gap-4", gone && "opacity-60")}>
      {span ? (
        <DateBlock date={span.start} color={color} />
      ) : (
        <div className="bg-muted/50 h-[4.6rem] w-14 shrink-0 animate-pulse rounded-xl motion-reduce:animate-none" />
      )}
      <div className="min-w-0 flex-1">
        <h3
          className={cn(
            "font-display text-foreground text-[1.5rem] leading-tight font-medium text-balance [overflow-wrap:anywhere]",
            gone && "line-through decoration-1",
          )}
        >
          {title || <span className="text-muted-foreground">Untitled event</span>}
        </h3>
        {before?.title && <Was>{before.title}</Was>}
        {span && (
          <p className="mt-1 text-sm">
            <span className="text-foreground">{spanText(span)}</span>
            {!span.allDay && <span className="text-muted-foreground">, {spanLength(span)}</span>}
            {before?.span && <Was>{spanText(before.span)}</Was>}
          </p>
        )}
        {(location || before?.location) && (
          <p className="text-foreground/85 mt-1 flex items-start gap-1.5 text-sm">
            <MapPinIcon className="text-muted-foreground mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {location || <span className="text-muted-foreground">No place</span>}
              {before?.location !== undefined && <Was>{before.location || "no place"}</Was>}
            </span>
          </p>
        )}
        {meet && (
          <p className="text-foreground/85 mt-1 flex items-center gap-1.5 text-sm">
            <VideoIcon className="text-muted-foreground size-3.5" /> Google Meet
          </p>
        )}
        <Guests guests={guests} />
        {description && (
          <p className="text-muted-foreground mt-2 line-clamp-3 text-xs leading-relaxed whitespace-pre-line">
            {description}
          </p>
        )}
      </div>
    </div>
  );
}

const asGuests = (addresses: string[] | undefined): Guest[] =>
  (addresses ?? []).map((a) => parsePerson(a));

const viewGuests = (event: CalendarEventView | undefined): Guest[] =>
  (event?.attendees ?? []).filter((a) => !a.self).map((a) => ({ email: a.email, name: a.name }));

function useColor(account: string | undefined, event?: CalendarEventView) {
  const tone = useAccountTone()(account);
  return event?.color ?? tone.color;
}

function Notice({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground mt-3 text-xs">{children}</p>;
}

function Outcome({
  state,
  error,
  failed,
  done,
  event,
  account,
  children,
}: {
  state: ReturnType<typeof stateOf>;
  error?: string;
  failed: string;
  done: string;
  event?: CalendarEventView;
  account?: string;
  children: ReactNode;
}) {
  if (state === "skipped") return <Skipped />;
  if (state === "failed")
    return (
      <Failed>
        {failed}: {error}
      </Failed>
    );
  if (state === "done") {
    const href = event && calendarEventUrl(event.htmlLink, event.account ?? account ?? "");
    return <Done link={href ? { href, label: "Open in Google Calendar" } : undefined}>{done}</Done>;
  }
  return children;
}

export const EventCreateCard: ToolCallMessagePartComponent<CreateArgs, CalendarChangeResult> = (
  props,
) => {
  const { args = {}, result } = props;
  const state = stateOf(props, result);
  const event = result?.event;
  // Left out, it goes in the default account, and the card says which that is.
  const account = useAccountEmail(result?.account ?? args.account);
  const color = useColor(account, event);
  const span = event ? eventSpan(event) : spanFromArgs(args.start, args.end, args.durationMinutes);
  const guests = event ? viewGuests(event) : asGuests(args.attendees);
  return (
    <ActionCard
      label="New event"
      icon={<CalendarPlusIcon />}
      state={state}
      heading={
        <>
          New event
          <AccountTag account={account} className="ms-auto" />
        </>
      }
    >
      <Ticket
        span={span}
        title={event?.title ?? args.summary}
        location={event?.location ?? args.location}
        meet={Boolean(event?.meetLink ?? args.addMeet)}
        guests={guests}
        description={event?.description ?? args.description}
        color={color}
      />
      {state === "pending" && guests.length > 0 && args.notifyAttendees !== false && (
        <Notice>Guests get an invitation by email.</Notice>
      )}
      <Outcome
        state={state}
        error={result?.error}
        failed="Not added"
        done="Added to the calendar"
        event={event}
        account={account}
      >
        <ApprovalBar
          props={props}
          approve="Add to calendar"
          decline="Don't add"
          working="Adding"
          declined="Not added"
        />
      </Outcome>
    </ActionCard>
  );
};

/** Guests after the change, marked as added or removed against who was there before. */
function guestChanges(before: Guest[], after: Guest[] | undefined): Guest[] {
  if (!after) return before;
  const had = new Set(before.map((g) => g.email.toLowerCase()));
  const has = new Set(after.map((g) => g.email.toLowerCase()));
  return [
    ...after.map((g) => (had.has(g.email.toLowerCase()) ? g : { ...g, change: "added" as const })),
    ...before
      .filter((g) => !has.has(g.email.toLowerCase()))
      .map((g) => ({ ...g, change: "removed" as const })),
  ];
}

export const EventUpdateCard: ToolCallMessagePartComponent<UpdateArgs, CalendarChangeResult> = (
  props,
) => {
  const { args = {}, result } = props;
  const state = stateOf(props, result);
  const current = useEvent(args, !result && props.status.type !== "running");
  const before = current.data;
  const event = result?.event;
  const account = result?.account ?? args.account;
  const color = useColor(account, event ?? before);

  const beforeSpan = before ? eventSpan(before) : undefined;
  const span = event
    ? eventSpan(event)
    : beforeSpan
      ? movedSpan(beforeSpan, args.start, args.end)
      : spanFromArgs(args.start, args.end, undefined);
  const title = event?.title ?? args.summary ?? before?.title;
  const location = event?.location ?? args.location ?? before?.location;
  const moved = beforeSpan && span && spanText(beforeSpan) !== spanText(span);
  const guests = guestChanges(
    viewGuests(before),
    event ? viewGuests(event) : args.attendees && asGuests(args.attendees),
  );

  return (
    <ActionCard
      label="Change event"
      icon={<PencilLineIcon />}
      state={state}
      heading={
        <>
          Change event
          <AccountTag account={account} className="ms-auto" />
        </>
      }
    >
      {current.isError && !result ? (
        <p className="text-rose mt-2 text-sm">Couldn't load the event to show the change.</p>
      ) : (
        <Ticket
          span={span}
          title={title}
          before={{
            title: before && title !== before.title ? before.title : undefined,
            span: moved ? beforeSpan : undefined,
            location:
              before && args.location !== undefined && args.location !== before.location
                ? (before.location ?? "")
                : undefined,
          }}
          location={location}
          meet={Boolean(event?.meetLink ?? before?.meetLink ?? args.addMeet)}
          guests={guests}
          color={color}
        />
      )}
      {state === "pending" && guests.length > 0 && args.notifyAttendees !== false && (
        <Notice>Guests are told about the change by email.</Notice>
      )}
      <Outcome
        state={state}
        error={result?.error}
        failed="Not changed"
        done="Updated"
        event={event}
        account={account}
      >
        <ApprovalBar
          props={props}
          approve="Save changes"
          decline="Keep it as it is"
          working="Saving"
          declined="Left as it was"
        />
      </Outcome>
    </ActionCard>
  );
};

export const EventDeleteCard: ToolCallMessagePartComponent<
  EventRef & { notifyAttendees?: boolean },
  CalendarChangeResult
> = (props) => {
  const { args = {}, result } = props;
  const state = stateOf(props, result);
  const current = useEvent(args, !result && props.status.type !== "running");
  const event = result?.event ?? current.data;
  const account = result?.account ?? args.account;
  const color = useColor(account, event);
  const guests = viewGuests(event);
  return (
    <ActionCard
      label="Delete event"
      icon={<CalendarX2Icon />}
      state={state}
      heading={
        <>
          Delete event
          <AccountTag account={account} className="ms-auto" />
        </>
      }
    >
      {current.isError && !result ? (
        <p className="text-rose mt-2 text-sm">Couldn't load the event.</p>
      ) : (
        <Ticket
          span={event && eventSpan(event)}
          title={event?.title}
          location={event?.location}
          guests={guests}
          color={color}
          gone={state === "done"}
        />
      )}
      {state === "pending" && guests.length > 0 && args.notifyAttendees !== false && (
        <Notice>Guests are told it's cancelled.</Notice>
      )}
      {state === "pending" && event?.recurring && (
        <Notice>
          {event.series
            ? "This repeats, and every date in the series is deleted."
            : "This repeats. Only this date is deleted."}
        </Notice>
      )}
      <Outcome state={state} error={result?.error} failed="Not deleted" done="Deleted">
        <ApprovalBar
          props={props}
          approve="Delete event"
          decline="Keep it"
          working="Deleting"
          declined="Kept"
          danger
        />
      </Outcome>
    </ActionCard>
  );
};

const ANSWERS = { accepted: "Yes", declined: "No", tentative: "Maybe" } as const;

export const EventRespondCard: ToolCallMessagePartComponent<
  EventRef & { response?: keyof typeof ANSWERS; comment?: string },
  CalendarChangeResult
> = (props) => {
  const { args = {}, result } = props;
  const state = stateOf(props, result);
  const current = useEvent(args, !result && props.status.type !== "running");
  const event = result?.event ?? current.data;
  const account = result?.account ?? args.account;
  const color = useColor(account, event);
  const answer = args.response ? ANSWERS[args.response] : undefined;
  return (
    <ActionCard
      label="Answer invitation"
      icon={<CalendarCheckIcon />}
      state={state}
      heading={
        <>
          {event?.organizer ? `Invitation from ${event.organizer}` : "Invitation"}
          <AccountTag account={account} className="ms-auto" />
        </>
      }
    >
      <Ticket
        span={event && eventSpan(event)}
        title={event?.title}
        location={event?.location}
        meet={Boolean(event?.meetLink)}
        color={color}
      />
      {answer && (
        <p className="mt-3 text-sm">
          <span className="text-muted-foreground">Your answer: </span>
          <span className="text-foreground font-medium">{answer}</span>
          {args.comment && (
            <span className="text-foreground/80 mt-0.5 block italic">“{args.comment}”</span>
          )}
        </p>
      )}
      <Outcome
        state={state}
        error={result?.error}
        failed="Not answered"
        done={`Answered ‘${answer ?? "?"}’`}
        event={event}
        account={account}
      >
        <ApprovalBar
          props={props}
          approve={answer ? `Send ‘${answer}’` : "Send answer"}
          decline="Don't answer"
          working="Answering"
          declined="Not answered"
        />
      </Outcome>
    </ActionCard>
  );
};
