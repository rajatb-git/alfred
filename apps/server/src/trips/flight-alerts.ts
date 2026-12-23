import type { TripBooking, TripRecord } from "@alfred/shared";
import type { Db } from "../db/client";
import { parseWhen } from "../lib/zoned-time";
import { sendPush } from "../push/push";
import { airportIn } from "./airports";
import { flightNow, hasFlightKey } from "./flights";
import { changeBooking, dayOf, listTrips } from "./store";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** Airlines move their estimate by a few minutes all the time. */
const WORTH_TELLING_MS = 10 * MINUTE_MS;

/** Notifies the owner when a flight's departure time or gate changes, or it's cancelled. */
export async function tellOfChanges(db: Db, hoursAhead: number): Promise<void> {
  if (!(await hasFlightKey(db))) return;
  for (const trip of await listTrips(db)) {
    for (const booking of trip.bookings) {
      if (booking.kind !== "flight" || !booking.start.includes("T")) continue;
      try {
        await tellOf(db, trip, booking, hoursAhead);
      } catch (error) {
        console.error(`[alfred] couldn't check ${booking.title}:`, error);
      }
    }
  }
}

async function tellOf(db: Db, trip: TripRecord, booking: TripBooking, hoursAhead: number) {
  // What was told of another day or number says nothing about this flight.
  const of = `${booking.title} ${booking.start}`;
  const told = booking.told?.of === of ? booking.told : undefined;
  if (told?.over) return;
  const zone = airportIn(booking.from)?.timezone ?? "UTC";
  const booked = parseWhen(booking.start, zone).ms;
  const expected = told ? Date.parse(told.leaves) : booked;
  if (booked > Date.now() + hoursAhead * HOUR_MS || expected < Date.now() - 6 * HOUR_MS) return;

  const { status, number, origin, leavesAt } = await flightNow(db, booking);
  if (!status?.leaves) return;
  const at = (iso: string) =>
    new Date(iso).toLocaleTimeString("en-US", {
      timeZone: origin?.timezone ?? zone,
      hour: "numeric",
      minute: "2-digit",
    });
  const before = told?.leaves ?? leavesAt ?? status.scheduledOut ?? status.leaves;
  const isMoved = Math.abs(Date.parse(status.leaves) - Date.parse(before)) >= WORTH_TELLING_MS;
  const gate = status.gate
    ? `gate ${status.gate}${status.terminal ? `, terminal ${status.terminal}` : ""}`
    : told?.gate;
  // At the first look the gate isn't news.
  const isNewGate = Boolean(told && gate && gate !== told.gate);
  const isCancelled = status.state === "cancelled";
  // Once it's left the gate, neither can change any more.
  const isOver = !["on-time", "delayed"].includes(status.state);

  await changeBooking(db, booking.id, {
    // A smaller move isn't told, so it's still measured from the time that was.
    told: { of, leaves: isMoved ? status.leaves : before, gate, over: isOver },
  });
  if (!isCancelled && (isOver || (!isMoved && !isNewGate))) return;

  let title = `${number} leaves at ${at(status.leaves)}`;
  if (isCancelled) title = `${number} is cancelled`;
  else if (!isMoved) title = `${number} leaves from ${gate}`;
  const body = isCancelled
    ? "Ask your airline for another flight. The page for the day has its link and your confirmation number."
    : [
        isMoved && `It was ${at(before)}.`,
        isMoved && gate && `It leaves from ${gate}.`,
        isNewGate && told?.gate && `It was ${told.gate}.`,
        !isMoved && `It leaves at ${at(status.leaves)}.`,
      ]
        .filter(Boolean)
        .join(" ");
  await sendPush(db, {
    title,
    body,
    url: `/trips/${trip.id}/today?day=${dayOf(booking.start)}`,
    tag: `${booking.id}-change`,
  });
}
