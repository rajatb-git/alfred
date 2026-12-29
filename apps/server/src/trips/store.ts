import type { TripBooking, TripDocument, TripPage, TripQuestion, TripRecord } from "@alfred/shared";
import { all, type Db, one, run } from "../db/client";
import { newId, nowIso } from "../lib/ids";
import { addDays, isoDate, parseIsoDate } from "../lib/zoned-time";
import { deleteUpload } from "../uploads/store";

type Row = {
  id: string;
  title: string;
  destination: string;
  starts_on: string;
  ends_on: string;
  from_email: number;
  page: string;
};
/** `fromEmail` marks a trip that Alfred made from bookings, which may join another one. */
export type SavedTrip = TripRecord & { fromEmail: boolean; questions: TripQuestion[] };
export type NewBooking = Omit<TripBooking, "id">;
/** A booking as an email tells of it. */
export type MailBooking = NewBooking & { cancelled?: boolean };

export const TRAVEL = new Set(["flight", "train", "bus", "boat"]);
export const dayOf = (time: string) => time.slice(0, 10);
export const shift = (day: string, days: number) => isoDate(addDays(parseIsoDate(day)!, days));
const same = (a?: string, b?: string) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();

/** Every trip with its bookings, the soonest first. */
export async function listTrips(db: Db): Promise<SavedTrip[]> {
  const rows = await all<Row>(db, "SELECT * FROM trips ORDER BY starts_on");
  const bookings = await all<{ id: string; trip_id: string; booking: string }>(
    db,
    "SELECT * FROM trip_bookings ORDER BY starts",
  );
  const questions = await all<{
    id: string;
    trip_id: string;
    booking_id: string | null;
    question: string;
  }>(db, "SELECT * FROM trip_questions WHERE answered = 0 AND trip_id IS NOT NULL");
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    destination: row.destination,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    fromEmail: Boolean(row.from_email),
    bookings: bookings
      .filter((booking) => booking.trip_id === row.id)
      .map(({ id, booking }) => ({ id, ...(JSON.parse(booking) as NewBooking) })),
    questions: questions
      .filter((question) => question.trip_id === row.id)
      .map(({ id, booking_id, question }) => {
        const { text, options, input } = JSON.parse(question);
        const labels = options.map((option: { label: string }) => option.label);
        return { id, text, options: labels, input, bookingId: booking_id ?? undefined };
      }),
    page: { sections: [], ...(JSON.parse(row.page) as Partial<TripPage>) },
  }));
}

export const getTrip = async (db: Db, id: string) =>
  (await listTrips(db)).find((trip) => trip.id === id);

export async function saveTrip(
  db: Db,
  input: Pick<TripRecord, "title" | "destination" | "startsOn" | "endsOn"> & {
    id?: string;
    fromEmail?: boolean;
  },
): Promise<SavedTrip> {
  const id = input.id ?? newId("trip", 10);
  await run(
    db,
    `INSERT INTO trips (id, title, destination, starts_on, ends_on, from_email, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET title = excluded.title, destination = excluded.destination,
       starts_on = excluded.starts_on, ends_on = excluded.ends_on, from_email = excluded.from_email`,
    [
      id,
      input.title,
      input.destination,
      input.startsOn,
      input.endsOn,
      input.fromEmail ? 1 : 0,
      nowIso(),
    ],
  );
  return (await getTrip(db, id))!;
}

/** Deletes the files of a booking's passes and receipts. */
export async function deleteFiles(
  db: Db,
  dataDir: string,
  documents: TripDocument[] = [],
): Promise<void> {
  for (const { images, fileId } of documents) {
    for (const id of fileId ? [...images, fileId] : images) await deleteUpload(db, dataDir, id);
  }
}

export async function removeTrip(db: Db, dataDir: string, id: string): Promise<boolean> {
  const trip = await getTrip(db, id);
  if (!trip) return false;
  await run(db, "DELETE FROM trip_questions WHERE trip_id = ? AND answered = 0", [id]);
  for (const booking of trip.bookings) await deleteFiles(db, dataDir, booking.documents);
  await run(db, "DELETE FROM trip_bookings WHERE trip_id = ?", [id]);
  await run(db, "DELETE FROM trips WHERE id = ?", [id]);
  if (trip.page.photo) await deleteUpload(db, dataDir, trip.page.photo.uploadId);
  return true;
}

/** Changes a trip's page, starting from how it is now, as the owner may be ticking things off. */
export async function updatePage(
  db: Db,
  id: string,
  change: (page: TripPage) => TripPage,
): Promise<void> {
  const trip = await getTrip(db, id);
  if (!trip) return;
  await run(db, "UPDATE trips SET page = ? WHERE id = ?", [JSON.stringify(change(trip.page)), id]);
}

/**
 * Makes a trip's dates hold its bookings. One that Alfred made from bookings has just their dates;
 * the owner's own dates only stretch.
 */
export async function fitDates(db: Db, tripId: string): Promise<void> {
  const trip = await getTrip(db, tripId);
  if (!trip?.bookings.length) return;
  const days = trip.bookings.flatMap((b) => [dayOf(b.start), dayOf(b.end ?? b.start)]);
  if (!trip.fromEmail) days.push(trip.startsOn, trip.endsOn);
  days.sort();
  await saveTrip(db, { ...trip, startsOn: days[0]!, endsOn: days.at(-1)! });
}

const numberIn = (title: string) => /\d{1,4}\b/.exec(title)?.[0];

/** Adds a booking to a trip, or updates the one it's about. */
export async function addBooking(db: Db, tripId: string, booking: NewBooking): Promise<string> {
  const trip = (await getTrip(db, tripId))!;
  const known = trip.bookings.find((item) => {
    if (item.kind !== booking.kind) return false;
    if (item.kind === "flight" && dayOf(item.start) === dayOf(booking.start)) {
      // One email can say "Minneapolis" and "DELTA 1482", and the next "MSP" and "DL 1482".
      const number = numberIn(item.title);
      if (number && number === numberIn(booking.title)) return true;
    }
    if (item.confirmation && same(item.confirmation, booking.confirmation)) {
      // The way there and the way back often share one confirmation, and so do two hotels that
      // were booked together.
      return TRAVEL.has(item.kind)
        ? same(item.from, booking.from) && same(item.to, booking.to)
        : same(item.title, booking.title) || item.start === booking.start;
    }
    return item.start === booking.start && same(item.title, booking.title);
  });
  if (known) {
    await changeBooking(db, known.id, booking);
    return known.id;
  }
  const id = newId("bkg", 8);
  await run(db, "INSERT INTO trip_bookings (id, trip_id, booking, starts) VALUES (?, ?, ?, ?)", [
    id,
    tripId,
    JSON.stringify(booking),
    booking.start,
  ]);
  await fitDates(db, tripId);
  return id;
}

/** Changes what a booking says. A new time is notified about anew. */
/** Changes what's given of a booking. Null takes something out. */
export async function changeBooking(
  db: Db,
  id: string,
  change: { [K in keyof NewBooking]?: NewBooking[K] | null },
): Promise<boolean> {
  const row = await one<{ trip_id: string; booking: string }>(
    db,
    "SELECT trip_id, booking FROM trip_bookings WHERE id = ?",
    [id],
  );
  if (!row) return false;
  const given = Object.entries(change)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => [key, value ?? undefined]);
  const booking = { ...JSON.parse(row.booking), ...Object.fromEntries(given) } as NewBooking;
  await run(
    db,
    `UPDATE trip_bookings SET booking = ?, notified = CASE WHEN starts = ? THEN notified ELSE 0 END,
       starts = ? WHERE id = ?`,
    [JSON.stringify(booking), booking.start, booking.start, id],
  );
  await fitDates(db, row.trip_id);
  return true;
}

export async function removeBooking(db: Db, dataDir: string, id: string): Promise<boolean> {
  const row = await one<{ trip_id: string; booking: string }>(
    db,
    "SELECT trip_id, booking FROM trip_bookings WHERE id = ?",
    [id],
  );
  if (!row) return false;
  await deleteFiles(db, dataDir, (JSON.parse(row.booking) as NewBooking).documents);
  await run(db, "DELETE FROM trip_questions WHERE booking_id = ? AND answered = 0", [id]);
  await run(db, "DELETE FROM trip_bookings WHERE id = ?", [id]);
  await fitDates(db, row.trip_id);
  return true;
}

/** Moves bookings to another trip as they are, with their passes. */
export async function moveBookings(db: Db, bookings: TripBooking[], tripId: string): Promise<void> {
  for (const { id } of bookings) {
    await run(db, "UPDATE trip_bookings SET trip_id = ? WHERE id = ?", [tripId, id]);
  }
  await fitDates(db, tripId);
}

/** "Lisbon" for "Lisbon, PT (LIS)". */
export const cityOf = (place = "") =>
  place
    .replace(/\(.*?\)/g, "")
    .split(",")[0]!
    .trim();

/**
 * Where a trip goes: the city of the longest stay, or else where the travel stops for longest, so
 * a change of planes doesn't name it.
 */
function destinationOf(bookings: NewBooking[]): string | undefined {
  const length = (from: string, to: string) => Date.parse(to) - Date.parse(from);
  const [stay] = bookings
    .filter((b) => b.kind === "stay" && b.city)
    .sort((a, b) => length(b.start, b.end ?? b.start) - length(a.start, a.end ?? a.start));
  const legs = bookings.filter((b) => TRAVEL.has(b.kind) && b.to);
  const last = legs.at(-1);
  let longest: NewBooking | undefined;
  // With no way home booked yet, the last leg is the one that gets there.
  if (last && !same(cityOf(last.to), cityOf(legs[0]!.from))) longest = last;
  else {
    const stop = (i: number) => length(legs[i]!.end ?? legs[i]!.start, legs[i + 1]!.start);
    const order = legs.slice(0, -1).map((_, i) => i);
    longest = legs[order.sort((a, b) => stop(b) - stop(a))[0] ?? 0];
  }
  const place = stay?.city ?? longest?.to ?? bookings.find((b) => b.city)?.city;
  return place?.replace(/\s*\(.*?\)/g, "").trim();
}

/** Whether a trip is on between two days. A night flight can be a day either side. */
export const onThen = (trip: TripRecord, from: string, to: string) =>
  trip.startsOn <= shift(to, 1) && trip.endsOn >= shift(from, -1);

/**
 * The trip that bookings belong to: the one that has them already, the one on at that time, or the
 * one whose place they leave from.
 */
export function tripOf(trips: SavedTrip[], bookings: NewBooking[]): SavedTrip | undefined {
  const first = bookings.map((b) => dayOf(b.start)).sort()[0]!;
  const last = bookings
    .map((b) => dayOf(b.end ?? b.start))
    .sort()
    .at(-1)!;
  return (
    trips.find((trip) =>
      trip.bookings.some(
        (item) =>
          item.confirmation && bookings.some((b) => same(b.confirmation, item.confirmation)),
      ),
    ) ??
    trips.find((trip) => onThen(trip, first, last)) ??
    trips.find((trip) => {
      const place = trip.destination.split(",")[0]!.trim().toLowerCase();
      return bookings.some(
        (b) =>
          TRAVEL.has(b.kind) &&
          b.from?.toLowerCase().includes(place) &&
          dayOf(b.start) >= trip.startsOn &&
          dayOf(b.start) <= shift(trip.startsOn, 60),
      );
    })
  );
}

/**
 * Puts the bookings from one email or event in the trip they belong to. Travel or a stay that fits
 * none makes a new trip; a dinner that fits none isn't part of one.
 */
export async function fileBookings(db: Db, dataDir: string, found: MailBooking[]): Promise<void> {
  for (const gone of found.filter((booking) => booking.cancelled)) {
    for (const trip of await listTrips(db)) {
      const booking = trip.bookings.find(
        (item) =>
          item.kind === gone.kind &&
          item.confirmation &&
          same(item.confirmation, gone.confirmation) &&
          (!gone.from || same(item.from, gone.from)),
      );
      if (!booking) continue;
      await removeBooking(db, dataDir, booking.id);
      if (trip.fromEmail && trip.bookings.length === 1) await removeTrip(db, dataDir, trip.id);
    }
  }
  const bookings = found.filter((booking) => !booking.cancelled);
  if (!bookings.length) return;

  const starts = bookings.map((b) => dayOf(b.start)).sort();
  const ends = bookings.map((b) => dayOf(b.end ?? b.start)).sort();
  const first = starts[0]!;
  const last = ends.at(-1)!;
  let trip = tripOf(await listTrips(db), bookings);
  if (!trip) {
    const stay = bookings.find((b) => b.kind === "stay");
    const travel =
      bookings.find((b) => TRAVEL.has(b.kind)) ?? bookings.find((b) => b.kind === "car");
    if (!stay && !travel) return;
    const destination = destinationOf(bookings) ?? stay?.place ?? "Trip";
    trip = await saveTrip(db, {
      title: cityOf(destination),
      destination,
      startsOn: first,
      endsOn: last,
      fromEmail: true,
    });
  }
  for (const { cancelled: _, ...booking } of bookings) {
    await addBooking(db, trip.id, booking);
  }

  // The hotel can be what shows that two flights are one trip.
  const now = (await getTrip(db, trip.id))!;
  for (const other of await listTrips(db)) {
    if (other.id === now.id || !other.fromEmail) continue;
    if (!onThen(other, now.startsOn, now.endsOn)) continue;
    await moveBookings(db, other.bookings, now.id);
    await removeTrip(db, dataDir, other.id);
  }

  // Each email can show better where it goes. A name the owner gave stays.
  const whole = (await getTrip(db, trip.id))!;
  const destination = destinationOf(whole.bookings);
  if (whole.fromEmail && destination) {
    await saveTrip(db, { ...whole, title: cityOf(destination), destination });
  }
}

/** The trip meant by its id, or by words of its name or destination. */
export function findTrip(trips: SavedTrip[], asked: string): SavedTrip | undefined {
  const words = asked.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const scored = trips.map((trip) => ({
    trip,
    hits: words.filter((word) => `${trip.title} ${trip.destination}`.toLowerCase().includes(word))
      .length,
  }));
  const [best] = scored.sort((a, b) => b.hits - a.hits);
  return trips.find((trip) => trip.id === asked) ?? (best?.hits ? best.trip : undefined);
}
