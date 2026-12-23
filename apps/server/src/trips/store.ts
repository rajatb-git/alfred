import type { TripBooking, TripPage, TripRecord } from "@alfred/shared";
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
export type SavedTrip = TripRecord & { fromEmail: boolean };
export type NewBooking = Omit<TripBooking, "id">;
/** A booking as an email tells of it. */
export type MailBooking = NewBooking & { cancelled?: boolean };

const TRAVEL = new Set(["flight", "train", "bus", "boat"]);
const dayOf = (time: string) => time.slice(0, 10);
const shift = (day: string, days: number) => isoDate(addDays(parseIsoDate(day)!, days));
const same = (a?: string, b?: string) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();

/** Every trip with its bookings, the soonest first. */
export async function listTrips(db: Db): Promise<SavedTrip[]> {
  const rows = await all<Row>(db, "SELECT * FROM trips ORDER BY starts_on");
  const bookings = await all<{ id: string; trip_id: string; booking: string }>(
    db,
    "SELECT * FROM trip_bookings ORDER BY starts",
  );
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

export async function removeTrip(db: Db, dataDir: string, id: string): Promise<boolean> {
  const trip = await getTrip(db, id);
  if (!trip) return false;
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

/** Adds a booking to a trip, or updates the one it's about. The trip's dates stretch to hold it. */
export async function addBooking(db: Db, tripId: string, booking: NewBooking): Promise<string> {
  const trip = (await getTrip(db, tripId))!;
  const known = trip.bookings.find((item) => {
    if (item.kind !== booking.kind) return false;
    if (item.confirmation && same(item.confirmation, booking.confirmation)) {
      // The way there and the way back often share one confirmation.
      return same(item.from, booking.from) && same(item.to, booking.to);
    }
    return item.start === booking.start && same(item.title, booking.title);
  });
  const { id: _, ...before } = known ?? { id: "" };
  const merged = {
    ...before,
    ...Object.fromEntries(Object.entries(booking).filter(([, value]) => value !== undefined)),
  };
  const id = known?.id ?? newId("bkg", 8);
  await run(
    db,
    "INSERT OR REPLACE INTO trip_bookings (id, trip_id, booking, starts, notified) VALUES (?, ?, ?, ?, ?)",
    [
      id,
      tripId,
      JSON.stringify(merged),
      booking.start,
      known?.start === booking.start ? await wasNotified(db, id) : 0,
    ],
  );
  const days = [trip.startsOn, trip.endsOn, dayOf(booking.start), dayOf(booking.end ?? "")];
  const [first, ...rest] = days.filter(Boolean).sort();
  await saveTrip(db, { ...trip, startsOn: first!, endsOn: rest.at(-1)! });
  return id;
}

async function wasNotified(db: Db, id: string): Promise<number> {
  const row = await one<{ notified: number }>(
    db,
    "SELECT notified FROM trip_bookings WHERE id = ?",
    [id],
  );
  return Number(row?.notified ?? 0);
}

export async function removeBooking(db: Db, id: string): Promise<boolean> {
  return (await run(db, "DELETE FROM trip_bookings WHERE id = ?", [id])) > 0;
}

/** "Lisbon" for "Lisbon, PT (LIS)". */
const cityOf = (place = "") =>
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

/**
 * Puts the bookings from one email in the trip they belong to: the one that has them already, the
 * one on at that time, or the one whose place they leave from. Travel or a stay that fits none
 * makes a new trip; a dinner that fits none isn't part of one.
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
      await removeBooking(db, booking.id);
      if (trip.fromEmail && trip.bookings.length === 1) await removeTrip(db, dataDir, trip.id);
    }
  }
  const bookings = found.filter((booking) => !booking.cancelled);
  if (!bookings.length) return;

  const starts = bookings.map((b) => dayOf(b.start)).sort();
  const ends = bookings.map((b) => dayOf(b.end ?? b.start)).sort();
  const first = starts[0]!;
  const last = ends.at(-1)!;
  // A night flight or a late arrival can be a day either side.
  const onThen = (trip: TripRecord, from: string, to: string) =>
    trip.startsOn <= shift(to, 1) && trip.endsOn >= shift(from, -1);
  const trips = await listTrips(db);
  let trip =
    trips.find((t) =>
      t.bookings.some(
        (item) =>
          item.confirmation && bookings.some((b) => same(b.confirmation, item.confirmation)),
      ),
    ) ??
    trips.find((t) => onThen(t, first, last)) ??
    trips.find((t) => {
      const place = t.destination.split(",")[0]!.trim().toLowerCase();
      return bookings.some(
        (b) =>
          TRAVEL.has(b.kind) &&
          b.from?.toLowerCase().includes(place) &&
          dayOf(b.start) >= t.startsOn &&
          dayOf(b.start) <= shift(t.startsOn, 60),
      );
    });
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
    for (const { id: _, ...booking } of other.bookings) await addBooking(db, now.id, booking);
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
