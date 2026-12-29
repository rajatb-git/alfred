import type { BookingKind, TripBooking, TripRecord } from "@alfred/shared";
import {
  BedDoubleIcon,
  BusIcon,
  CarIcon,
  LightbulbIcon,
  type LucideIcon,
  PencilIcon,
  PlaneIcon,
  PlusIcon,
  ShipIcon,
  TicketIcon,
  TrainFrontIcon,
  UtensilsIcon,
  XIcon,
} from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FormButtons } from "@/features/settings/parts";
import { gmailThreadUrl } from "@/features/tools/google/format";
import { useFocusOnClose } from "@/hooks/use-focus-on-close";
import { jsonBody } from "@/lib/api";
import { asDate, clock, type DayEntry, daysOf, entriesFor, gapsIn, mapUrl } from "./format";
import { useTripChange } from "./queries";

const KINDS: Record<BookingKind, { Icon: LucideIcon; name: string }> = {
  flight: { Icon: PlaneIcon, name: "Flight" },
  train: { Icon: TrainFrontIcon, name: "Train" },
  bus: { Icon: BusIcon, name: "Bus" },
  boat: { Icon: ShipIcon, name: "Boat" },
  car: { Icon: CarIcon, name: "Car" },
  stay: { Icon: BedDoubleIcon, name: "Place to stay" },
  food: { Icon: UtensilsIcon, name: "Table" },
  activity: { Icon: TicketIcon, name: "Activity" },
};

/** "9:40 AM to 12:25 PM", with the day when it ends on another one. */
function times({ start, end, kind }: TripBooking): string {
  const from = start.slice(11);
  const to = end?.slice(11);
  if (!from) return "";
  if (!to || kind === "stay" || kind === "car") return clock(from);
  const later = end!.slice(0, 10) !== start.slice(0, 10);
  const day = later
    ? `, ${asDate(end!).toLocaleDateString(undefined, { weekday: "short", day: "numeric" })}`
    : "";
  return `${clock(from)} to ${clock(to)}${day}`;
}

function Entry({ trip, entry }: { trip: TripRecord; entry: DayEntry }) {
  const change = useTripChange();
  const [doing, setDoing] = useState<"changing" | "removing">();
  const changeRef = useFocusOnClose<HTMLButtonElement>(doing === "changing");
  const removeRef = useFocusOnClose<HTMLButtonElement>(doing === "removing");
  if (entry.type === "idea") {
    return (
      <li className="flex gap-3.5">
        <LightbulbIcon aria-hidden className="text-muted-foreground/70 mt-1 size-4 shrink-0" />
        <div>
          <p className="text-foreground/90">{entry.idea.title}</p>
          {entry.idea.text && (
            <p className="text-muted-foreground text-sm leading-relaxed">{entry.idea.text}</p>
          )}
        </div>
      </li>
    );
  }
  const { booking } = entry;
  const { Icon, name } = KINDS[booking.kind];
  const path = `/${trip.id}/bookings/${booking.id}`;
  if (doing === "changing") {
    return (
      <li>
        <BookingForm trip={trip} booking={booking} onDone={() => setDoing(undefined)} />
      </li>
    );
  }
  // An address without its city could be anywhere.
  const { place: address = "", city = "" } = booking;
  const place = address.includes(city) ? address : `${address}, ${city}`;
  if (entry.type === "checkout") {
    return (
      <li className="flex gap-3.5">
        <Icon aria-hidden className="text-brass mt-1 size-4 shrink-0" />
        <p className="text-foreground">
          {booking.kind === "car" ? "Give back" : "Check out of"} {booking.title}
          {entry.time && <span className="text-muted-foreground">, by {clock(entry.time)}</span>}
        </p>
      </li>
    );
  }
  const notes = [
    booking.from && booking.to && `${booking.from} to ${booking.to}`,
    booking.details,
  ].filter(Boolean);
  return (
    <li className="group/booking flex gap-3.5">
      <Icon role="img" aria-label={name} className="text-brass mt-1 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-foreground">
          <span className="font-medium">{booking.title}</span>
          {times(booking) && (
            <span className="text-muted-foreground tabular-nums">, {times(booking)}</span>
          )}
        </p>
        {notes.length > 0 && (
          <p className="text-muted-foreground text-sm leading-relaxed">{notes.join(". ")}</p>
        )}
        <p className="text-muted-foreground flex flex-wrap gap-x-4 text-sm">
          {booking.confirmation && (
            <span>
              Confirmation{" "}
              <span className="text-foreground font-mono select-all">{booking.confirmation}</span>
            </span>
          )}
          {booking.place && (
            <a
              href={mapUrl(place)}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-4"
            >
              {booking.place}
            </a>
          )}
          {booking.account && booking.threadId && (
            <a
              href={gmailThreadUrl(booking.account, booking.threadId)}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-4"
            >
              Open the email
            </a>
          )}
          {booking.calendar && (
            <a
              href={booking.calendar}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-4"
            >
              In your calendar
            </a>
          )}
          {booking.calendar === false && <span>Not in your calendar</span>}
        </p>
        {doing === "removing" && (
          <p role="status" className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            Take it off the trip{booking.documents?.length ? ", with its documents" : ""}?
            <Button
              variant="outline"
              size="sm"
              autoFocus
              disabled={change.isPending}
              onClick={() => change.mutate({ path, init: { method: "DELETE" } })}
            >
              Take it off
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setDoing(undefined)}>
              Keep it
            </Button>
          </p>
        )}
      </div>
      <span className="flex shrink-0 opacity-0 transition-opacity group-hover/booking:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
        <Button
          ref={changeRef}
          variant="ghost"
          size="icon"
          className="text-muted-foreground size-7 pointer-coarse:size-10"
          aria-label={`Change ${booking.title}`}
          onClick={() => setDoing("changing")}
        >
          <PencilIcon />
        </Button>
        <Button
          ref={removeRef}
          variant="ghost"
          size="icon"
          className="text-muted-foreground size-7 pointer-coarse:size-10"
          aria-label={`Take ${booking.title} off the trip`}
          onClick={() => setDoing("removing")}
        >
          <XIcon />
        </Button>
      </span>
    </li>
  );
}

/** Writing down something that's booked, for what didn't come by email, or changing it. */
function BookingForm({
  trip,
  booking,
  onDone,
}: {
  trip: TripRecord;
  booking?: TripBooking;
  onDone: () => void;
}) {
  const change = useTripChange();
  const [kind, setKind] = useState<BookingKind>(booking?.kind ?? "stay");
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector("select")?.focus(), []);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const field = (name: string) => String(form.get(name) ?? "").trim() || undefined;
    const time = (name: string) => {
      const day = field(`${name}-day`);
      const hour = field(`${name}-time`);
      return day && (hour ? `${day}T${hour}` : day);
    };
    const written = {
      kind,
      title: field("title"),
      start: time("start"),
      end: time("end"),
      from: field("from"),
      to: field("to"),
      place: field("place"),
      confirmation: field("confirmation"),
      details: field("details"),
    };
    const path = `/${trip.id}/bookings`;
    change.mutate(
      booking
        ? { path: `${path}/${booking.id}`, init: jsonBody(written, "PUT") }
        : { path, init: jsonBody(written) },
      { onSuccess: onDone },
    );
  };
  const travels = ["flight", "train", "bus", "boat"].includes(kind);
  type TextField = "title" | "from" | "to" | "place" | "confirmation" | "details";
  const text = (name: TextField, label: string, required = false) => (
    <Field label={label}>
      {(id) => (
        <Input
          id={id}
          name={name}
          required={required}
          maxLength={120}
          autoComplete="off"
          defaultValue={booking?.[name]}
        />
      )}
    </Field>
  );
  const when = (name: "start" | "end", label: string, required = false) => (
    <Field label={label}>
      {(id) => (
        <div className="flex gap-2">
          <Input
            id={id}
            type="date"
            name={`${name}-day`}
            required={required}
            defaultValue={booking ? booking[name]?.slice(0, 10) : required ? trip.startsOn : ""}
          />
          <Input
            type="time"
            name={`${name}-time`}
            aria-label={`${label}, time`}
            defaultValue={booking?.[name]?.slice(11)}
            className="w-32"
          />
        </div>
      )}
    </Field>
  );
  return (
    <form
      ref={form}
      onSubmit={submit}
      onKeyDown={(e) => e.key === "Escape" && onDone()}
      className="glass-strong mt-4 rounded-2xl p-5"
    >
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label="What is it">
          {(id) => (
            <select
              id={id}
              value={kind}
              onChange={(e) => setKind(e.target.value as BookingKind)}
              className="border-input bg-background/60 h-9 w-full rounded-md border px-2 text-sm"
            >
              {Object.entries(KINDS).map(([value, { name }]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {text("title", travels ? "Number" : "Name", true)}
        {when("start", kind === "stay" ? "Check-in" : travels ? "Leaves" : "Starts", true)}
        {when("end", kind === "stay" ? "Check-out" : travels ? "Arrives" : "Ends")}
        {travels ? (
          <>
            {text("from", "From")}
            {text("to", "To")}
          </>
        ) : (
          text("place", "Address")
        )}
        {text("confirmation", "Confirmation number")}
        {text("details", "Notes")}
      </div>
      <FormButtons
        busy={change.isPending}
        label={booking ? "Save" : "Add booking"}
        busyLabel="Saving"
        onCancel={onDone}
      />
    </form>
  );
}

/** The trip day by day: what's booked, and Alfred's ideas around it. */
export function TripDays({ trip }: { trip: TripRecord }) {
  const [adding, setAdding] = useState(false);
  const addRef = useFocusOnClose<HTMLButtonElement>(adding);
  const days = daysOf(trip).map((day) => ({ day, entries: entriesFor(trip, day) }));
  const gaps = gapsIn(trip);
  return (
    <section aria-label="Day by day" className="mt-12">
      <div className="flex items-center gap-3">
        <h2 className="font-display text-foreground flex-1 text-2xl font-medium">Day by day</h2>
        {!adding && (
          <Button ref={addRef} variant="outline" size="sm" onClick={() => setAdding(true)}>
            <PlusIcon />
            Add a booking
          </Button>
        )}
      </div>
      {adding && <BookingForm trip={trip} onDone={() => setAdding(false)} />}
      <ol className="mt-4">
        {days.map(({ day, entries }) => (
          <li
            key={day}
            className="border-border/70 grid gap-x-6 gap-y-3 border-t py-4 sm:grid-cols-[7.5rem_1fr]"
          >
            <h3 className="text-foreground">
              <span className="font-display text-xl">
                {asDate(day).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
              </span>
              <span className="text-muted-foreground block text-sm max-sm:ms-2 max-sm:inline">
                {asDate(day).toLocaleDateString(undefined, { weekday: "long" })}
              </span>
            </h3>
            {entries.length ? (
              <ul className="space-y-4">
                {entries.map((entry) => (
                  <Entry
                    key={`${entry.type} ${entry.type === "idea" ? entry.idea.id : entry.booking.id}`}
                    trip={trip}
                    entry={entry}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">Nothing planned</p>
            )}
            {gaps[day] && <p className="text-brass text-sm sm:col-start-2">{gaps[day]}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}
