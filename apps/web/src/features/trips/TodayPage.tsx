import type { TripAirportNow, TripBooking, TripRecord, TripToday } from "@alfred/shared";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CrosshairIcon,
  LoaderIcon,
  NavigationIcon,
} from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, jsonBody } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Documents } from "./Documents";
import { FlightToday } from "./FlightToday";
import { asDate, clock, daysOf, degrees, entriesFor, isoDay, mapUrl, span, timeAt } from "./format";
import { useTripChange, useTripToday } from "./queries";

/** The page looks every minute, so an answer older than this wasn't renewed. */
const OLD_MS = 3 * 60_000;
const LEADS = [30, 45, 60, 90, 120, 150, 180, 210, 240];

/** The next thing to get to: when to leave, and the way there. */
function Next({
  trip,
  booking,
  today,
  zone,
  isToday,
  locate,
}: {
  trip: TripRecord;
  booking: TripBooking;
  today: TripToday;
  zone?: string;
  isToday: boolean;
  locate?: () => void;
}) {
  const change = useTripChange();
  const { drive, leaveBy, beThereBy, leadMinutes = 0, connection, airport } = today;
  const leave = leaveBy ?? beThereBy;
  const left = leave ? Math.round((Date.parse(leave) - Date.now()) / 60_000) : 0;
  const place = airport?.airport.code ?? booking.title;
  const slower = drive?.minutes && drive.usualMinutes ? drive.minutes - drive.usualMinutes : 0;
  const leads = [...new Set([...LEADS, leadMinutes])].sort((a, b) => a - b);
  return (
    <section aria-label="Next" className="border-brass/50 bg-brass/10 rounded-2xl border p-5">
      {connection !== undefined ? (
        <>
          <p className="font-display text-foreground text-4xl leading-tight font-medium">
            {span(connection)} to change planes
          </p>
          <p className="text-foreground mt-1.5 text-lg">
            {booking.title} leaves at {timeAt(today.next!.at, zone)}.
          </p>
        </>
      ) : (
        <>
          <p className="text-muted-foreground">
            {isToday && left < 0 ? "Time to go" : isToday && `In ${span(left)}`}
          </p>
          <p
            className={cn(
              "font-display text-[2.6rem] leading-tight font-medium",
              isToday && left < 0 ? "text-rose" : "text-foreground",
            )}
          >
            {leaveBy ? "Leave by" : "Be there by"}{" "}
            <span className="whitespace-nowrap">{timeAt(leave!, zone)}</span>
          </p>
          <p className="text-foreground mt-1.5 text-lg">
            {booking.title} {booking.kind === "flight" ? "leaves" : "is"} at{" "}
            {timeAt(today.next!.at, zone)}
            {leaveBy && beThereBy && beThereBy !== today.next!.at
              ? `, so be at ${place} by ${timeAt(beThereBy, zone)}`
              : ""}
            .
          </p>
          {booking.kind === "flight" && (
            <label className="text-muted-foreground mt-2 flex items-center gap-2 text-sm">
              Be at the airport
              <select
                value={leadMinutes}
                onChange={(e) =>
                  change.mutate({
                    path: `/${trip.id}/bookings/${booking.id}`,
                    init: jsonBody({ leadMinutes: Number(e.target.value) }, "PATCH"),
                  })
                }
                className="border-input bg-background/60 text-foreground h-9 rounded-md border px-2"
              >
                {leads.map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {span(minutes)}
                  </option>
                ))}
              </select>
              before
            </label>
          )}
        </>
      )}
      {drive && (
        <div className="mt-4">
          {drive.minutes !== undefined ? (
            <p className="text-foreground text-lg">
              {span(drive.minutes)} by car from {drive.from}
              {isToday && slower >= 5 && (
                <span className="text-rose">, {slower} more than usual</span>
              )}
              <span className="text-muted-foreground block text-base">
                {drive.miles} miles{drive.road && ` by ${drive.road}`}, with the traffic right now
              </span>
            </p>
          ) : (
            <p className="text-muted-foreground">{drive.note}</p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button asChild size="lg" className="h-12 px-6 text-base">
              <a href={drive.navigateUrl} target="_blank" rel="noopener noreferrer">
                <NavigationIcon />
                Navigate
              </a>
            </Button>
            {locate && (
              <Button variant="outline" size="lg" className="h-12" onClick={locate}>
                <CrosshairIcon />
                From where I am
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/** Where the owner sets off from, asked once when nothing says it. */
function AskHome({ onSaved }: { onSaved: () => void }) {
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const address = String(new FormData(e.currentTarget).get("address"));
    try {
      await api("/api/trips/home", jsonBody({ address }, "PUT"));
      onSaved();
    } catch (error) {
      toast.error((error as Error).message);
    }
  };
  return (
    <form onSubmit={(e) => void save(e)} className="glass-strong mt-4 rounded-2xl p-5">
      <label htmlFor="trip-home">Where do you live? Alfred uses it to say when to leave.</label>
      <div className="mt-2 flex gap-2">
        <Input id="trip-home" name="address" required minLength={5} autoComplete="street-address" />
        <Button type="submit" variant="outline">
          Save
        </Button>
      </div>
    </form>
  );
}

function AirportNow({ now }: { now: TripAirportNow }) {
  const { airport, delays, hasDelays, security, mapUrl: map } = now;
  return (
    <section aria-label={airport.name} className="glass-strong mt-4 rounded-2xl p-5">
      <h2 className="text-foreground text-xl font-medium">{airport.name}</h2>
      {security ? (
        <p className="text-foreground mt-2 text-lg">
          Security: about {security.minutes} minutes
          {security.precheckMinutes !== undefined && `, ${security.precheckMinutes} with PreCheck`}
          <span className="text-muted-foreground block text-base">
            {security.measured
              ? `Measured by the airport at ${timeAt(security.updatedAt)}.`
              : "An estimate for this hour, not a measurement: this airport doesn't share its lines."}{" "}
            <a
              href={security.url}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-4"
            >
              Security Wait Times
            </a>
          </span>
        </p>
      ) : (
        <p className="text-muted-foreground mt-2">Nobody shares this airport's security lines.</p>
      )}
      {hasDelays && (
        <p className={cn("mt-3 text-lg", delays.length ? "text-rose" : "text-foreground")}>
          {delays.length ? `${delays.join(". ")}.` : "No delays announced by the FAA."}
        </p>
      )}
      <Button variant="outline" asChild className="mt-4">
        <a href={map} target="_blank" rel="noopener noreferrer">
          See how busy it is on Google Maps
        </a>
      </Button>
    </section>
  );
}

/** A trip's page for the day itself, to use with one hand and a suitcase in the other. */
export function TodayPage({ trip }: { trip: TripRecord }) {
  const days = daysOf(trip);
  const now = isoDay(new Date());
  // Before the trip it shows the first day, to get ready, and after it the last.
  const [day, setDay] = useState(() => [now, days[0]!, days.at(-1)!].sort()[1]!);
  const [here, setHere] = useState<string>();
  const query = useTripToday(trip.id, day, here);
  const today = query.data;
  // The minutes left count down between two looks.
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  const isToday = day === now;
  // The phone keeps the last answer for when there's no signal; it mustn't pass for a new one.
  const isOld = today && Date.now() - Date.parse(today.checkedAt) > OLD_MS;
  const at = days.indexOf(day);
  const booking = (id?: string) => trip.bookings.find((b) => b.id === id);
  const next = booking(today?.next?.bookingId);
  const flights = trip.bookings.filter(
    (b) => b.kind === "flight" && (b.start.startsWith(day) || (b.end ?? b.start).startsWith(day)),
  );
  const rest = entriesFor(trip, day).filter(
    (entry) => entry.type === "idea" || entry.booking.kind !== "flight",
  );
  const weather = trip.page.weather?.days.find((d) => d.day === day);
  const locate = () =>
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => setHere(`${coords.latitude.toFixed(4)},${coords.longitude.toFixed(4)}`),
      () => toast.error("Your phone didn't share where it is. Allow location for Alfred."),
    );
  const step = (to: number) => days[to] && setDay(days[to]);

  return (
    <article className="mx-auto max-w-xl text-base">
      <header className="mb-4 flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          className="size-11"
          aria-label="The day before"
          disabled={at <= 0}
          onClick={() => step(at - 1)}
        >
          <ChevronLeftIcon />
        </Button>
        <div className="flex-1 text-center">
          <h1 className="font-display text-foreground text-3xl leading-tight font-medium">
            {isToday ? "Today" : asDate(day).toLocaleDateString(undefined, { weekday: "long" })}
          </h1>
          <p className="text-muted-foreground">
            {trip.title},{" "}
            {asDate(day).toLocaleDateString(undefined, { month: "long", day: "numeric" })}
            {weather && `, up to ${degrees(weather.high)}`}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="size-11"
          aria-label="The day after"
          disabled={at < 0 || at >= days.length - 1}
          onClick={() => step(at + 1)}
        >
          <ChevronRightIcon />
        </Button>
      </header>

      {isOld && (
        <p role="status" className="border-rose/40 bg-rose/10 mb-4 rounded-xl border p-3.5">
          Alfred can't be reached. This is from {timeAt(today.checkedAt)}, so times and gates may
          have changed.
        </p>
      )}
      {!today && query.isPending && (
        <p role="status" className="text-muted-foreground flex items-center gap-2.5">
          <LoaderIcon className="text-brass size-4 animate-spin motion-reduce:animate-none" />
          Looking at the traffic and your flight
        </p>
      )}
      {query.isError && !today && (
        <p className="text-rose">Couldn't load the day: {query.error.message}</p>
      )}
      {today && next && (
        <Next
          trip={trip}
          booking={next}
          today={today}
          zone={today.flights.find((f) => f.bookingId === next.id)?.origin?.timezone}
          isToday={isToday}
          // Browsers only share the place on https.
          locate={isToday && window.isSecureContext ? locate : undefined}
        />
      )}
      {today && !next && isToday && (
        <p className="text-foreground text-lg">Nothing more to get to today.</p>
      )}
      {today && next && !today.hasHome && !here && <AskHome onSaved={() => void query.refetch()} />}
      {flights.map((flight) => (
        <FlightToday
          key={flight.id}
          trip={trip}
          booking={flight}
          flight={today?.flights.find((f) => f.bookingId === flight.id)}
          hasFlightStatus={today?.hasFlightStatus ?? true}
        />
      ))}
      {today?.airport && isToday && <AirportNow now={today.airport} />}

      {rest.length > 0 && (
        <section aria-label="The rest of the day" className="mt-8">
          <h2 className="font-display text-foreground text-2xl font-medium">
            {flights.length ? "The rest of the day" : "The day"}
          </h2>
          <ul className="mt-2">
            {rest.map((entry) =>
              entry.type === "idea" ? (
                <li key={entry.idea.id} className="border-border/70 border-t py-4">
                  <p className="text-foreground">{entry.idea.title}</p>
                  <p className="text-muted-foreground">{entry.idea.text}</p>
                </li>
              ) : (
                <li
                  key={`${entry.type} ${entry.booking.id}`}
                  className="border-border/70 border-t py-4"
                >
                  <p className="text-foreground text-lg">
                    {entry.type === "checkout" && "Check out of "}
                    {entry.booking.title}
                    {entry.time && (
                      <span className="text-muted-foreground">
                        , {entry.type === "checkout" && "by "}
                        {clock(entry.time)}
                      </span>
                    )}
                  </p>
                  {entry.type === "booking" && (
                    <>
                      <p className="text-muted-foreground">
                        {[
                          entry.booking.place,
                          entry.booking.details,
                          entry.booking.confirmation &&
                            `confirmation ${entry.booking.confirmation}`,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-start gap-2">
                        {entry.booking.place && (
                          <Button variant="outline" asChild>
                            <a
                              href={mapUrl(
                                [entry.booking.place, entry.booking.city]
                                  .filter(Boolean)
                                  .join(", "),
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <NavigationIcon />
                              Map
                            </a>
                          </Button>
                        )}
                        <Documents trip={trip} booking={entry.booking} />
                      </div>
                    </>
                  )}
                </li>
              ),
            )}
          </ul>
        </section>
      )}
    </article>
  );
}
