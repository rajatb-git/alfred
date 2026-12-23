import type { TripBooking, TripQuestion } from "@alfred/shared";
import { all, type Db, one, run } from "../db/client";
import { newId } from "../lib/ids";
import { DAY_MS } from "../lib/zoned-time";
import { sendPush } from "../push/push";
import {
  bookingOf,
  clockIn,
  eventsFor,
  LOOK_AHEAD_DAYS,
  looksLikeTravel,
  readCalendar,
  readingOf,
  type TripEvent,
} from "./calendar";
import {
  addBooking,
  changeBooking,
  cityOf,
  dayOf,
  fileBookings,
  fitDates,
  listTrips,
  moveBookings,
  type NewBooking,
  onThen,
  removeBooking,
  type SavedTrip,
  saveTrip,
  shift,
  TRAVEL,
  tripOf,
} from "./store";
import { placeOf } from "./weather";

/** What an answer does. */
type Change =
  | { type: "change"; bookingId: string; set: Partial<NewBooking> }
  | { type: "remove"; bookingId: string }
  | { type: "split"; bookingId: string }
  | { type: "file"; booking: NewBooking }
  | { type: "trip"; title: string; destination: string; startsOn: string; endsOn: string }
  | { type: "dates"; tripId: string; startsOn: string; endsOn: string };

type Doubt = {
  /** What it's about, so that the same thing is only asked once. */
  key: string;
  tripId?: string;
  bookingId?: string;
  text: string;
  options: { label: string; change?: Change }[];
  input?: "time" | "date";
};

/** Times closer than this are the same; people round them in a calendar. */
const CLOSE_MS = 15 * 60_000;

/** "Jun 2 at 9:40 AM", or "Jun 2" with no time. */
export function words(time: string): string {
  const date = new Date(`${time.includes("T") ? time : `${time}T12:00`}:00Z`);
  const day = date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  if (!time.includes("T")) return day;
  const clock = { hour: "numeric", minute: "2-digit", timeZone: "UTC" } as const;
  return `${day} at ${date.toLocaleTimeString("en-US", clock)}`;
}

/** Whether a booking and its event give the same time. `zone` is the destination's time zone. */
function agrees(booking: TripBooking, event: TripEvent, zone: string | undefined): boolean {
  const sameDay = dayOf(event.start) === dayOf(booking.start);
  if (booking.kind === "stay") {
    const lastDay = dayOf(booking.end ?? booking.start);
    // One event for the check-in or the check-out, or one over the whole stay, to its last day or night.
    if (dayOf(event.start) === dayOf(event.end)) return sameDay || dayOf(event.start) === lastDay;
    const ends = [lastDay, shift(lastDay, -1)];
    return sameDay && (!booking.end || ends.includes(dayOf(event.end)));
  }
  if (!booking.start.includes("T") || !event.start.includes("T")) return sameDay;
  const clocks = [event.start, ...(zone ? [clockIn(event.startMs, zone)] : [])];
  return clocks.some((time) => Math.abs(Date.parse(time) - Date.parse(booking.start)) <= CLOSE_MS);
}

/** The booking's times as its event has them. */
function timesFrom(event: TripEvent, booking: TripBooking): Partial<NewBooking> {
  if (booking.kind === "stay" || event.start.includes("T")) {
    return { start: event.start, end: event.end };
  }
  // An event that's all day moves the booking to its day, and says nothing about the hour.
  const days = Math.round(
    (Date.parse(dayOf(event.start)) - Date.parse(dayOf(booking.start))) / DAY_MS,
  );
  const moved = (time: string) => shift(dayOf(time), days) + time.slice(10);
  return { start: moved(booking.start), end: booking.end && moved(booking.end) };
}

/** What a booking leaves open: a time to leave, or a day to check out. */
function missingFrom(trip: SavedTrip, booking: TripBooking): Doubt[] {
  const about = { tripId: trip.id, bookingId: booking.id, options: [] };
  if (TRAVEL.has(booking.kind) && !booking.start.includes("T")) {
    return [
      {
        ...about,
        key: `leaves ${booking.title} ${booking.start}`,
        text: `What time does ${booking.title} leave on ${words(booking.start)}? I couldn't find it.`,
        input: "time",
      },
    ];
  }
  if (booking.kind === "stay" && !booking.end) {
    return [
      {
        ...about,
        key: `leaves ${booking.title} ${booking.start}`,
        text: `When do you check out of ${booking.title}? You check in on ${words(dayOf(booking.start))}, and I couldn't find the last day.`,
        input: "date",
      },
    ];
  }
  return [];
}

/** Stays that don't fit: two for the same nights, or one in a city nothing else mentions. */
function oddStays(trip: SavedTrip): Doubt[] {
  const doubts: Doubt[] = [];
  const stays = trip.bookings.filter((b) => b.kind === "stay" && b.end);
  for (const [i, a] of stays.entries()) {
    for (const b of stays.slice(i + 1)) {
      if (dayOf(b.start) >= dayOf(a.end!) || dayOf(a.start) >= dayOf(b.end!)) continue;
      doubts.push({
        key: `both ${a.title} ${a.start} ${b.title} ${b.start}`,
        tripId: trip.id,
        text: `You have two places to stay for the same nights: ${a.title}, ${words(dayOf(a.start))} to ${words(dayOf(a.end!))}, and ${b.title}, ${words(dayOf(b.start))} to ${words(dayOf(b.end!))}. Are both right?`,
        options: [
          { label: "Yes, keep both" },
          { label: `Only ${a.title}`, change: { type: "remove", bookingId: b.id } },
          { label: `Only ${b.title}`, change: { type: "remove", bookingId: a.id } },
        ],
      });
    }
  }
  for (const stay of trip.bookings) {
    const city = cityOf(stay.city);
    // What the owner put on the trip themselves is no question.
    if (stay.kind !== "stay" || !city || !(stay.threadId || stay.calendar)) continue;
    const others = trip.bookings.filter((b) => b.id !== stay.id);
    const known = [
      trip.title,
      trip.destination,
      ...others.flatMap((b) => [b.from, b.to, b.city, b.place]),
    ];
    if (known.join(" ").toLowerCase().includes(city.toLowerCase())) continue;
    doubts.push({
      key: `where ${stay.title} ${stay.start} ${trip.destination}`,
      tripId: trip.id,
      bookingId: stay.id,
      text: `${stay.title} is in ${city}, which nothing else on this trip mentions. Is it part of ${trip.title}?`,
      options: [
        { label: "Yes, keep it here" },
        { label: "No, it's another trip", change: { type: "split", bookingId: stay.id } },
      ],
    });
  }
  return doubts;
}

/** Marks a question asked again as the flight is a day away. */
const DUE = " due";

/** An event with no booking: whether it belongs on a trip, or is one. */
function askAboutEvent(event: TripEvent, booking: NewBooking, trips: SavedTrip[]): Doubt[] {
  const when =
    dayOf(event.start) === dayOf(event.end)
      ? words(event.start)
      : `${words(dayOf(event.start))} to ${words(dayOf(event.end))}`;
  const key = `event ${event.title} ${event.start}`;
  const no = { label: "No, leave it out" };
  if ((booking.kind as string) === "trip") {
    const dates = { startsOn: dayOf(event.start), endsOn: dayOf(event.end) };
    const trip = trips.find((t) => onThen(t, dates.startsOn, dates.endsOn));
    if (!trip) {
      const change: Change = {
        type: "trip",
        title: booking.city ? cityOf(booking.city) : event.title,
        destination: booking.city ?? event.title,
        ...dates,
      };
      const text = `Your calendar has “${event.title}”, ${when}. Is it a trip I should keep a page for?`;
      return [{ key, text, options: [{ label: "Yes, add the trip", change }, no] }];
    }
    // With bookings, those say when it is.
    const same = trip.startsOn === dates.startsOn && trip.endsOn === dates.endsOn;
    const place = cityOf(trip.destination).toLowerCase();
    if (same || trip.bookings.length || !event.text.toLowerCase().includes(place)) return [];
    return [
      {
        key: `${key} ${event.end} ${trip.startsOn} ${trip.endsOn}`,
        tripId: trip.id,
        text: `The trip is ${words(trip.startsOn)} to ${words(trip.endsOn)}, but your calendar has “${event.title}” ${when}. Which is right?`,
        options: [
          { label: `${words(trip.startsOn)} to ${words(trip.endsOn)}` },
          {
            label: `${when}, as your calendar says`,
            change: { type: "dates", tripId: trip.id, ...dates },
          },
        ],
      },
    ];
  }
  // Not answered by the time a flight can be checked in for, it's asked once more.
  const isDue = booking.kind === "flight" && event.startMs - Date.now() < DAY_MS;
  const trip = tripOf(trips, [booking]);
  const startsATrip = TRAVEL.has(booking.kind) || ["stay", "car"].includes(booking.kind);
  if (!trip && !startsATrip) return [];
  return [
    {
      key: isDue ? `${key}${DUE}` : key,
      tripId: trip?.id,
      text: `${isDue ? "Check-in should be open. " : ""}Your calendar has “${event.title}”, ${when}, but I found no booking email for it. ${trip ? `Is it part of ${trip.title}?` : "Is it for a trip?"}`,
      options: [{ label: "Yes, add it", change: { type: "file", booking } }, no],
    },
  ];
}

/**
 * Compares every trip with the calendar. What only one of them knows is filled in, and what they
 * disagree on, or neither says, becomes a question. Gives back what kept it from looking.
 */
export async function checkCalendar(db: Db, dataDir: string, timezone: string): Promise<string[]> {
  const { events, problems } = await readCalendar(timezone);
  // Half a calendar would make bookings look missing, so it's all or nothing.
  if (problems.length) return problems;
  const today = clockIn(Date.now(), timezone).slice(0, 10);
  const last = shift(today, LOOK_AHEAD_DAYS - 1);
  const bookings = async () => (await listTrips(db)).flatMap((trip) => trip.bookings);

  // Google made these from emails, so they're bookings, though Alfred's search missed the email.
  const loose: { event: TripEvent; booking: NewBooking }[] = [];
  for (const event of events.filter(looksLikeTravel)) {
    if (event.end < today) continue;
    if ((await bookings()).some((booking) => eventsFor(booking, [event]).length)) continue;
    const { reading, isNew } = await readingOf(db, event);
    if (reading.kind === "none") continue;
    const booking = bookingOf(event, reading);
    if (event.fromGoogle && reading.kind !== "trip") {
      if (isNew) await fileBookings(db, dataDir, [booking]);
    } else loose.push({ event, booking });
  }

  const doubts: Doubt[] = [];
  for (const trip of await listTrips(db)) {
    let zone: string | undefined;
    for (const booking of trip.bookings) {
      if (booking.start < today || booking.start > last) continue;
      const [event] = eventsFor(booking, events);
      await changeBooking(db, booking.id, { calendar: event ? (event.link ?? "") : false });
      if (!event) {
        doubts.push(...missingFrom(trip, booking));
        continue;
      }
      if (!agrees(booking, event, undefined)) {
        // An event written on the clock at home is right too.
        zone ??= (await placeOf(trip.destination).catch(() => undefined))?.timezone;
        if (!agrees(booking, event, zone)) {
          const theirs = timesFrom(event, booking);
          const say = (time: { start?: string; end?: string }) =>
            booking.kind === "stay"
              ? `${words(dayOf(time.start!))} to ${words(dayOf(time.end ?? time.start!))}`
              : words(time.start!);
          const source = booking.threadId ? "the email" : "the trip";
          doubts.push({
            key: `time ${booking.title} ${say(booking)} ${say(theirs)}`,
            tripId: trip.id,
            bookingId: booking.id,
            text: `For ${booking.title}, ${source} says ${say(booking)}, but your calendar says ${say(theirs)}. Which is right?`,
            options: [
              { label: `${say(booking)}, as ${source} says` },
              {
                label: `${say(theirs)}, as your calendar says`,
                change: { type: "change", bookingId: booking.id, set: theirs },
              },
            ],
          });
          continue;
        }
      }
      // They agree, so the calendar can fill in what's missing.
      const timed = event.start.includes("T");
      const filled = {
        ...booking,
        start: !booking.start.includes("T") && timed ? event.start : booking.start,
        end:
          booking.end ?? (dayOf(event.end) > dayOf(booking.start) || timed ? event.end : undefined),
      };
      if (booking.kind === "stay") filled.start = booking.start;
      await changeBooking(db, booking.id, { start: filled.start, end: filled.end });
      doubts.push(...missingFrom(trip, filled));
    }
  }
  const trips = await listTrips(db);
  doubts.push(...trips.filter((trip) => trip.endsOn >= today).flatMap(oddStays));
  for (const { event, booking } of loose) doubts.push(...askAboutEvent(event, booking, trips));
  await keepQuestions(db, doubts);
  return [];
}

type Row = { id: string; key: string; question: string; answered: number };

/** Stores what's in doubt now, drops what no longer is, and tells the owner of anything new. */
async function keepQuestions(db: Db, doubts: Doubt[]): Promise<void> {
  const known = await all<Row>(db, "SELECT id, key, question, answered FROM trip_questions");
  const current = new Set(doubts.map(({ key }) => key));
  for (const row of known) {
    if (!row.answered && !current.has(row.key)) {
      await run(db, "DELETE FROM trip_questions WHERE id = ?", [row.id]);
    }
  }
  const fresh: Doubt[] = [];
  for (const { key, tripId, bookingId, ...question } of doubts) {
    if (known.some((row) => row.answered && key === `${row.key}${DUE}`)) continue;
    const args = [tripId ?? null, bookingId ?? null, JSON.stringify(question)];
    const row = known.find((item) => item.key === key);
    if (row) {
      await run(
        db,
        "UPDATE trip_questions SET trip_id = ?, booking_id = ?, question = ? WHERE id = ?",
        [...args, row.id],
      );
      continue;
    }
    await run(
      db,
      "INSERT OR IGNORE INTO trip_questions (trip_id, booking_id, question, id, key) VALUES (?, ?, ?, ?, ?)",
      [...args, newId("ask", 8), key],
    );
    fresh.push({ key, tripId, bookingId, ...question });
  }
  const [first] = fresh;
  if (!first) return;
  const tripId = fresh.every((doubt) => doubt.tripId === first.tripId) && first.tripId;
  await sendPush(db, {
    title: "Please check your trip",
    body: fresh.length === 1 ? first.text : `${fresh.length} things to check. ${first.text}`,
    url: tripId ? `/trips/${tripId}` : "/trips",
    tag: "trip-questions",
  });
}

/** The questions that aren't about a trip yet, such as whether an event is one. */
export async function looseQuestions(db: Db): Promise<TripQuestion[]> {
  const rows = await all<Row>(
    db,
    "SELECT * FROM trip_questions WHERE answered = 0 AND trip_id IS NULL",
  );
  return rows.map(({ id, question }) => {
    const { text, options, input } = JSON.parse(question) as Doubt;
    return { id, text, options: options.map(({ label }) => label), input };
  });
}

/** Does what the owner's answer says. Gives back what was wrong with it, if anything. */
export async function answerQuestion(
  db: Db,
  dataDir: string,
  id: string,
  answer: string,
): Promise<{ tripId?: string; error?: string }> {
  const row = await one<Row & { trip_id: string | null; booking_id: string | null }>(
    db,
    "SELECT * FROM trip_questions WHERE id = ? AND answered = 0",
    [id],
  );
  if (!row) return { error: "That question is settled already." };
  const { options, input } = JSON.parse(row.question) as Doubt;
  const said = answer.trim();
  let change: Change | undefined;
  let tripId = row.trip_id ?? undefined;

  if (input) {
    const booking = (await listTrips(db))
      .flatMap((trip) => trip.bookings)
      .find((item) => item.id === row.booking_id);
    if (!booking) return { error: "That booking isn't on a trip any more." };
    const [, hour, minute] = /^(\d{1,2}):(\d\d)$/.exec(said) ?? [];
    if (input === "time") {
      if (!hour || Number(hour) > 23 || Number(minute) > 59) {
        return { error: "Give the time on a 24-hour clock, such as 09:40 or 18:10." };
      }
      const start = `${dayOf(booking.start)}T${hour.padStart(2, "0")}:${minute}`;
      change = { type: "change", bookingId: booking.id, set: { start } };
    } else {
      if (!/^\d{4}-\d\d-\d\d$/.test(said) || said <= dayOf(booking.start)) {
        return { error: "Give a day after the check-in, such as 2027-06-09." };
      }
      change = { type: "change", bookingId: booking.id, set: { end: said } };
    }
  } else {
    const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    // "Yes" is enough when only one option starts that way. Two that do need more words.
    const likely = options.filter(({ label }) => said && plain(label).startsWith(plain(said)));
    const option =
      options.find(({ label }) => plain(label) === plain(said)) ??
      (likely.length === 1 ? likely[0] : undefined);
    if (!option) {
      return { error: `Pick one of: ${options.map(({ label }) => label).join("; ")}.` };
    }
    change = option.change;
  }

  if (change?.type === "change") await changeBooking(db, change.bookingId, change.set);
  if (change?.type === "remove") await removeBooking(db, dataDir, change.bookingId);
  if (change?.type === "dates" || change?.type === "trip") {
    const before = (await listTrips(db)).find((trip) => trip.id === tripId);
    tripId = (await saveTrip(db, { title: "", destination: "", ...before, ...change })).id;
  }
  if (change?.type === "file") {
    const { booking } = change;
    const trip = (await listTrips(db)).find((item) => item.id === tripId);
    tripId = trip?.id ?? (await newTripFor(db, booking));
    await addBooking(db, tripId, booking);
  }
  if (change?.type === "split") {
    const { bookingId } = change;
    const booking = (await listTrips(db))
      .flatMap((trip) => trip.bookings)
      .find((item) => item.id === bookingId);
    if (booking) {
      const from = tripId;
      tripId = await newTripFor(db, booking);
      await moveBookings(db, [booking], tripId);
      if (from) await fitDates(db, from);
    }
  }
  await run(db, "UPDATE trip_questions SET answered = 1 WHERE id = ?", [id]);
  return { tripId };
}

/** A trip of the owner's own for one booking, so that it no longer joins another by itself. */
async function newTripFor(db: Db, booking: NewBooking): Promise<string> {
  const destination = booking.city ?? booking.to ?? booking.title;
  const trip = await saveTrip(db, {
    title: cityOf(destination),
    destination,
    startsOn: dayOf(booking.start),
    endsOn: dayOf(booking.end ?? booking.start),
  });
  return trip.id;
}
