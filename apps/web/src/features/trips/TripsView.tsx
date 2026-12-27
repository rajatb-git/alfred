import type { TripRecord, TripsState } from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon, LoaderIcon, PlusIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Field, FormButtons, timeAgo } from "@/features/settings/parts";
import { useFocusOnClose } from "@/hooks/use-focus-on-close";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { uploadUrl } from "@/runtime/attachment-adapter";
import { browserTimezone } from "@/stores/chat-settings";
import { countdown, dateRange } from "./format";
import { useTrips } from "./queries";
import { closeTrips, openTripDay, openTrips } from "./route";
import { TodayPage } from "./TodayPage";
import { TripPage } from "./TripPage";
import { TripQuestions } from "./TripQuestions";

export type TripInput = Pick<TripRecord, "destination" | "startsOn" | "endsOn"> & {
  title?: string;
};

/** Where to, and when. Also changes a trip that's there. */
export function TripForm({
  trip,
  busy,
  onSave,
  onCancel,
}: {
  trip?: TripRecord;
  busy: boolean;
  onSave: (input: TripInput) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(trip?.title ?? "");
  const [destination, setDestination] = useState(trip?.destination ?? "");
  const [startsOn, setStartsOn] = useState(trip?.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(trip?.endsOn ?? "");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave({ destination, startsOn, endsOn, ...(title.trim() ? { title } : {}) });
  };
  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => e.key === "Escape" && onCancel()}
      className="glass-strong mt-5 rounded-2xl p-5"
    >
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label="Where to">
          {(id) => (
            <Input
              id={id}
              required
              autoFocus
              value={destination}
              maxLength={100}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="Lisbon, Portugal"
            />
          )}
        </Field>
        <Field label="Name (optional)">
          {(id) => (
            <Input
              id={id}
              value={title}
              maxLength={80}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Anniversary trip"
            />
          )}
        </Field>
        <Field label="First day">
          {(id) => (
            <Input
              id={id}
              type="date"
              required
              value={startsOn}
              onChange={(e) => {
                setStartsOn(e.target.value);
                if (!endsOn || endsOn < e.target.value) setEndsOn(e.target.value);
              }}
            />
          )}
        </Field>
        <Field label="Last day">
          {(id) => (
            <Input
              id={id}
              type="date"
              required
              min={startsOn}
              value={endsOn}
              onChange={(e) => setEndsOn(e.target.value)}
            />
          )}
        </Field>
      </div>
      <FormButtons
        busy={busy}
        label={trip ? "Save" : "Add trip"}
        busyLabel="Saving"
        onCancel={onCancel}
      />
    </form>
  );
}

/** A trip as a picture to open: its photo, name, dates and how long until it starts. */
function TripTile({ trip }: { trip: TripRecord }) {
  const doubts = trip.questions?.length ?? 0;
  const when = countdown(trip);
  return (
    <li>
      <button
        type="button"
        // Once it's on, the day is what's wanted.
        onClick={() => (when.startsWith("Day") ? openTripDay(trip.id) : openTrips(trip.id))}
        className="group focus-visible:ring-ring relative flex h-52 w-full flex-col justify-end overflow-hidden rounded-3xl bg-[#143039] p-5 text-start text-white outline-none focus-visible:ring-2"
      >
        {trip.page.photo && (
          <img
            src={uploadUrl(trip.page.photo.uploadId)}
            alt=""
            className="absolute inset-0 size-full object-cover transition-transform duration-500 group-hover:scale-[1.03] motion-reduce:transition-none"
          />
        )}
        <span
          aria-hidden
          className="absolute inset-0 bg-linear-to-t from-[#0b1c21]/90 via-[#0b1c21]/50 to-transparent"
        />
        <span className="relative text-sm text-white/85">{when}</span>
        <span className="font-display relative text-3xl leading-tight font-medium">
          {trip.title}
        </span>
        <span className="relative mt-1 text-sm text-white/85">
          {trip.building ? `${trip.building}…` : dateRange(trip)}
          {doubts > 0 && `. ${doubts} ${doubts === 1 ? "thing" : "things"} to check`}
        </span>
      </button>
    </li>
  );
}

/** Whether Alfred looks for trips in the mail, and how the last look went. */
function MailSwitch({ state }: { state: TripsState }) {
  const client = useQueryClient();
  const switchId = useId();
  const keep = (data: TripsState) => client.setQueryData(queryKeys.trips, data);
  const onError = (error: Error) => toast.error(error.message);
  const check = useMutation({
    mutationFn: () => api<TripsState>("/api/trips/check", { method: "POST" }),
    onSuccess: keep,
    onError,
  });
  const turn = useMutation({
    mutationFn: (enabled: boolean) =>
      api<TripsState>(
        "/api/trips/settings",
        jsonBody({ enabled, timezone: browserTimezone() }, "PUT"),
      ),
    onSuccess: (data) => {
      keep(data);
      // Joins the first look, which has already started, so its trips show when it's done.
      if (data.enabled) check.mutate();
    },
    onError,
  });
  return (
    <div className="mt-10 border-t border-border/70 pt-5 text-sm">
      <label htmlFor={switchId} className="flex items-center gap-2.5">
        <Switch
          id={switchId}
          checked={state.enabled}
          disabled={turn.isPending}
          onCheckedChange={(on) => turn.mutate(on)}
        />
        Find my trips in my email and calendar
      </label>
      <p className="text-muted-foreground mt-2 max-w-prose leading-relaxed">
        Alfred reads your booking emails with your own model, puts the flights, trains and hotels in
        the right trip, and compares them with your Google calendars. When the two disagree or
        something is missing, it asks you. The first look can take a few minutes.
      </p>
      {state.enabled && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            disabled={check.isPending}
            onClick={() => check.mutate()}
          >
            {check.isPending && <LoaderIcon className="animate-spin motion-reduce:animate-none" />}
            {check.isPending ? "Reading your email and calendar" : "Look now"}
          </Button>
          {state.checkedAt && !check.isPending && (
            <span className="text-muted-foreground">Last looked {timeAgo(state.checkedAt)}</span>
          )}
        </div>
      )}
      {state.enabled && state.error && !check.isPending && (
        <p className="text-rose mt-3">The last look didn't work: {state.error}</p>
      )}
    </div>
  );
}

function AllTrips({ state }: { state: TripsState }) {
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);
  const addRef = useFocusOnClose<HTMLButtonElement>(adding);
  const add = useMutation({
    mutationFn: (input: TripInput) => api<TripRecord>("/api/trips", jsonBody(input)),
    onSuccess: async (trip) => {
      setAdding(false);
      await client.invalidateQueries({ queryKey: queryKeys.trips });
      openTrips(trip.id);
    },
    onError: (error) => toast.error(error.message),
  });
  const upcoming = state.trips.filter((trip) => countdown(trip) !== "Over");
  const past = state.trips.filter((trip) => countdown(trip) === "Over").reverse();
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-display text-foreground flex-1 text-4xl font-medium">Trips</h1>
        {!adding && (
          <Button ref={addRef} variant="outline" onClick={() => setAdding(true)}>
            <PlusIcon />
            Add a trip
          </Button>
        )}
      </div>
      {adding && (
        <TripForm
          busy={add.isPending}
          onSave={(input) => add.mutate(input)}
          onCancel={() => setAdding(false)}
        />
      )}
      <TripQuestions questions={state.questions} />
      {upcoming.length > 0 ? (
        <ul className="cascade mt-6 grid gap-4 sm:grid-cols-2">
          {upcoming.map((trip) => (
            <TripTile key={trip.id} trip={trip} />
          ))}
        </ul>
      ) : (
        !adding && (
          <p className="text-muted-foreground mt-3 max-w-prose leading-relaxed">
            No trips coming up. Add one here, tell Alfred about it in a chat, or let Alfred find
            your bookings in your email.
          </p>
        )
      )}
      <MailSwitch state={state} />
      {past.length > 0 && (
        <section className="mt-8">
          <h2 className="text-foreground text-sm font-semibold">Past trips</h2>
          <ul className="mt-2">
            {past.map((trip) => (
              <li
                key={trip.id}
                className="border-border/70 border-b py-2.5 text-sm last:border-b-0"
              >
                <button
                  type="button"
                  onClick={() => openTrips(trip.id)}
                  className="text-foreground underline-offset-4 hover:underline"
                >
                  {trip.title}
                </button>
                <span className="text-muted-foreground ms-3">{dateRange(trip)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** Between a trip's plan and its page for the day. */
function TripTabs({ trip, today = false }: { trip: TripRecord; today?: boolean }) {
  const tab = (name: string, on: boolean, open: () => void) => (
    <button
      type="button"
      aria-current={on ? "page" : undefined}
      onClick={open}
      className={cn(
        "focus-visible:ring-ring flex-1 rounded-lg px-5 py-2 outline-none focus-visible:ring-2 sm:flex-none",
        on ? "bg-accent text-foreground font-medium" : "text-muted-foreground",
      )}
    >
      {name}
    </button>
  );
  return (
    <nav
      aria-label={trip.title}
      className="bg-muted/50 mb-5 flex w-full gap-1 rounded-xl p-1 sm:w-fit"
    >
      {tab("On the day", today, () => openTripDay(trip.id))}
      {tab("Plan", !today, () => openTrips(trip.id))}
    </nav>
  );
}

/** The trips, or the page of one of them, in the place of the chat. */
export function TripsView({ id, today }: { id?: string; today?: boolean }) {
  const trips = useTrips();
  const trip = id ? trips.data?.trips.find((t) => t.id === id) : undefined;
  return (
    <div className="scrollbar-thin h-full overflow-y-auto">
      <div className={cn("mx-auto max-w-4xl px-4 pt-4 pb-20 sm:px-8 md:pt-14")}>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground mb-4 -ms-2"
          onClick={() => (id ? openTrips() : closeTrips())}
        >
          <ArrowLeftIcon />
          {id ? "All trips" : "Back to the chat"}
        </Button>
        {trips.isError ? (
          <p className="text-rose text-sm">Couldn't load your trips: {trips.error.message}</p>
        ) : !trips.data ? (
          <div className="bg-muted/40 h-52 animate-pulse rounded-3xl motion-reduce:animate-none" />
        ) : !id ? (
          <AllTrips state={trips.data} />
        ) : trip ? (
          <>
            <TripTabs trip={trip} today={today} />
            {today ? (
              <TodayPage key={trip.id} trip={trip} />
            ) : (
              <TripPage key={trip.id} trip={trip} />
            )}
          </>
        ) : (
          <p className="text-muted-foreground">That trip isn't here. It may have been removed.</p>
        )}
      </div>
    </div>
  );
}
