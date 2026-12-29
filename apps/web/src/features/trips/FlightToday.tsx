import type { AirportWeather, TripBooking, TripFlight, TripRecord } from "@alfred/shared";
import { CheckIcon, CopyIcon, PlaneIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { openSettings } from "@/features/settings/route";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";
import { jsonBody } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Documents } from "./Documents";
import { dayAt, degrees, skyOf, span, timeAt, weekdayAt } from "./format";
import { useTripChange } from "./queries";

type Status = NonNullable<TripFlight["status"]>;

const minutesBetween = (from?: string, to?: string) =>
  from && to ? Math.round((Date.parse(to) - Date.parse(from)) / 60_000) : 0;

function statusWords({ state, scheduledOut, leaves }: Status): { words: string; bad?: boolean } {
  if (state === "delayed") {
    return { words: `Delayed ${span(minutesBetween(scheduledOut, leaves))}`, bad: true };
  }
  if (state === "cancelled") return { words: "Cancelled", bad: true };
  if (state === "diverted") return { words: "Going to another airport", bad: true };
  if (state === "taxiing") return { words: "Left the gate" };
  if (state === "flying") return { words: "In the air" };
  if (state === "landed") return { words: "Landed" };
  return { words: "On time" };
}

/** One end of the flight: where, when, and the terminal and gate in letters to read while walking. */
function End({
  label,
  airport,
  time,
  scheduled,
  day,
  terminal,
  gate,
  weather,
}: {
  label: string;
  airport?: TripFlight["origin"];
  time?: string;
  scheduled?: string;
  /** The day it's booked for, as a night flight lands on another. */
  day: string;
  terminal?: string;
  gate?: string;
  weather?: AirportWeather;
}) {
  const changed = Math.abs(minutesBetween(scheduled, time)) >= 5;
  const sky = weather?.code === undefined ? undefined : skyOf(weather.code);
  return (
    <div className="min-w-0">
      <p className="text-muted-foreground text-sm">
        {label} {airport?.city}
      </p>
      <p className="text-foreground text-2xl font-medium">{airport?.code ?? "?"}</p>
      {time && (
        <p className="text-foreground text-lg tabular-nums">
          {timeAt(time, airport?.timezone)}
          {dayAt(time, airport?.timezone) !== day && (
            <span className="text-base"> {weekdayAt(time, airport?.timezone)}</span>
          )}
          {changed && (
            <s className="text-muted-foreground ms-2 text-base">
              {timeAt(scheduled!, airport?.timezone)}
            </s>
          )}
        </p>
      )}
      <p className="text-foreground mt-1">
        {terminal && `Terminal ${terminal}`}
        {terminal && gate && ", "}
        {gate && <strong className="text-xl whitespace-nowrap">gate {gate}</strong>}
      </p>
      {sky && weather?.temperature !== undefined && (
        <p className="text-muted-foreground mt-1 flex items-center gap-1.5">
          <sky.Icon aria-hidden className="text-brass size-4 shrink-0" />
          {degrees(weather.temperature)} {sky.word}
        </p>
      )}
      {weather?.hazards.map((hazard) => (
        <p key={hazard} className="text-rose">
          {hazard}
        </p>
      ))}
      {weather?.alerts.map(({ event, until }) => (
        <p key={`${event} ${until}`} className="text-rose">
          {event}
          {until && ` until ${until}`}
        </p>
      ))}
    </div>
  );
}

/** Which airport it is, when the city has several or the booking doesn't say. */
function AskAirport({
  trip,
  booking,
  side,
}: {
  trip: TripRecord;
  booking: TripBooking;
  side: "from" | "to";
}) {
  const change = useTripChange();
  const city = booking[side]?.replace(/\s*\(.*?\)/, "");
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code")).toUpperCase();
    change.mutate({
      path: `/${trip.id}/bookings/${booking.id}`,
      init: jsonBody({ [side]: city ? `${city} (${code})` : code }, "PATCH"),
    });
  };
  const id = `airport-${booking.id}-${side}`;
  return (
    <form onSubmit={save} className="mt-3">
      <label htmlFor={id} className="text-sm">
        Which airport does {booking.title} {side === "from" ? "leave from" : "land at"}
        {city ? ` in ${city}` : ""}? Use its three letters, such as ORD.
      </label>
      <div className="mt-1.5 flex gap-2">
        <Input id={id} name="code" required pattern="[A-Za-z]{3}" maxLength={3} className="w-24" />
        <Button type="submit" variant="outline" disabled={change.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** How far the plane has come. */
function Plane({ flight }: { flight: TripFlight }) {
  const { plane, origin, destination } = flight;
  if (!plane) return null;
  const facts = [
    plane.altitudeFeet && `${plane.altitudeFeet.toLocaleString()} feet`,
    plane.speedMph && `${plane.speedMph} mph`,
  ].filter(Boolean);
  return (
    <div className="mt-5">
      {plane.percent !== undefined && (
        <div
          role="progressbar"
          aria-label="How far the plane has flown"
          aria-valuenow={plane.percent}
          className="bg-muted relative mx-3 mb-4 h-1.5 rounded-full"
        >
          <span
            className="bg-brass absolute inset-y-0 start-0 rounded-full"
            style={{ width: `${plane.percent}%` }}
          />
          <PlaneIcon
            aria-hidden
            className="text-brass bg-popover absolute top-1/2 size-6 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-full p-0.5"
            style={{ left: `${plane.percent}%` }}
          />
        </div>
      )}
      <p className="text-foreground">
        {plane.inbound
          ? `Your plane is still on its way to ${origin?.city}, ${plane.milesToGo.toLocaleString()} miles out.`
          : `${plane.milesToGo.toLocaleString()} miles to ${destination?.city}.`}{" "}
        <span className="text-muted-foreground">
          {facts.length > 0 && `It's at ${facts.join(", doing ")}.`}
        </span>
      </p>
    </div>
  );
}

export function FlightToday({
  trip,
  booking,
  flight,
  hasFlightStatus,
}: {
  trip: TripRecord;
  booking: TripBooking;
  flight?: TripFlight;
  hasFlightStatus: boolean;
}) {
  const change = useTripChange();
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  const [asking, setAsking] = useState(false);
  const { status, origin, destination } = flight ?? {};
  const said = status && statusWords(status);
  const off = Math.abs(minutesBetween(flight?.leavesAt, status?.scheduledOut));
  return (
    <section aria-label={booking.title} className="glass-strong mt-4 rounded-2xl p-5">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-foreground text-xl font-medium">{flight?.number ?? booking.title}</h2>
        <p className="text-muted-foreground flex-1">{flight?.airline}</p>
        {said && (
          <p className={cn("text-lg font-medium", said.bad ? "text-rose" : "text-verdigris")}>
            {said.words}
          </p>
        )}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-4">
        <End
          label="From"
          airport={origin}
          day={booking.start.slice(0, 10)}
          time={status?.leaves ?? flight?.leavesAt}
          scheduled={status?.scheduledOut}
          terminal={status?.terminal}
          gate={status?.gate}
          weather={flight?.weather?.from}
        />
        <End
          label="To"
          airport={destination}
          day={booking.start.slice(0, 10)}
          time={status?.arrives ?? flight?.arrivesAt}
          scheduled={status?.scheduledIn}
          terminal={status?.arrivalTerminal}
          gate={status?.arrivalGate}
          weather={flight?.weather?.to}
        />
      </div>
      {status?.bagBelt && (
        <p className="text-foreground mt-3 text-lg">Bags on belt {status.bagBelt}</p>
      )}
      {flight && !origin && <AskAirport trip={trip} booking={booking} side="from" />}
      {flight && !destination && <AskAirport trip={trip} booking={booking} side="to" />}
      {off >= 15 && status?.scheduledOut && (
        <div className="border-brass/40 bg-brass/5 mt-4 rounded-xl border p-3.5">
          <p>
            Your booking says it leaves at {timeAt(flight!.leavesAt!, origin?.timezone)}, but the
            airline's schedule says {timeAt(status.scheduledOut, origin?.timezone)}.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            disabled={change.isPending}
            onClick={() =>
              change.mutate({
                path: `/${trip.id}/bookings/${booking.id}`,
                init: jsonBody(
                  { start: localTime(status.scheduledOut!, origin?.timezone) },
                  "PATCH",
                ),
              })
            }
          >
            Use the airline's time
          </Button>
        </div>
      )}
      {flight?.statusNote && (
        <p className="text-muted-foreground mt-3">
          {flight.statusNote}
          {flight.isOld && ` This is as it was at ${timeAt(status!.checkedAt)}.`}
        </p>
      )}
      {!hasFlightStatus && flight?.number && (
        <p className="text-muted-foreground mt-3">
          Add a FlightAware key to see delays, gates and bag belts here.{" "}
          <button
            type="button"
            className="text-foreground underline underline-offset-4"
            onClick={() => openSettings("connections")}
          >
            Add it in Settings
          </button>
        </p>
      )}
      {flight && <Plane flight={flight} />}

      <div className="mt-5">
        <Documents trip={trip} booking={booking} />
      </div>

      <div className="border-border/70 mt-5 flex flex-wrap items-center gap-2 border-t pt-4">
        {booking.confirmation && (
          <Button
            variant="ghost"
            className="-ms-2"
            aria-label={`Copy confirmation number ${booking.confirmation}`}
            onClick={() => copyToClipboard(booking.confirmation!)}
          >
            {isCopied ? <CheckIcon /> : <CopyIcon />}
            <span className="font-mono text-base">{booking.confirmation}</span>
          </Button>
        )}
        {flight?.checkInUrl && <Out href={flight.checkInUrl}>Check in</Out>}
        {flight?.manageUrl && <Out href={flight.manageUrl}>Seats and bags</Out>}
        {flight?.trackUrl && <Out href={flight.trackUrl}>Track the plane</Out>}
        <button
          type="button"
          className="text-muted-foreground text-sm underline underline-offset-4"
          aria-expanded={asking}
          onClick={() => setAsking(!asking)}
        >
          Can Alfred do these?
        </button>
      </div>
      {asking && (
        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
          No. Airlines only let their own sites and apps check you in or sell you a bag, so these
          open the airline's page. Copy the confirmation number first; it asks for that and your
          last name. Then add the pass or receipt here, or share it to Alfred from the airline's
          app.
        </p>
      )}
    </section>
  );
}

const Out = ({ href, children }: { href: string; children: string }) => (
  <Button variant="outline" asChild>
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  </Button>
);

/** An instant as the clock at the airport has it, as 2027-06-02T09:40. */
function localTime(iso: string, timeZone?: string): string {
  const options = { timeZone, dateStyle: "short", timeStyle: "short", hourCycle: "h23" } as const;
  return new Date(iso).toLocaleString("sv-SE", options).replace(" ", "T");
}
