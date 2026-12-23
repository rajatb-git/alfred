import { z } from "zod";
import { type Db, run } from "../db/client";
import { googleErrorMessage } from "../google/client";
import { bodyText, header, timestampOf } from "../google/gmail/format";
import { askAboutEmail, type NewMail, unreadMail } from "../google/gmail/new-mail";
import { DAY_MS, isoDate, localParts, parseWhen } from "../lib/zoned-time";
import { sendPush } from "../push/push";
import { services } from "../services";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { keepFromEmail } from "./documents";
import { tellOfChanges } from "./flight-alerts";
import { checkCalendar } from "./questions";
import { fileBookings, listTrips, type MailBooking } from "./store";
import { FORECAST_DAYS, refreshWeather } from "./weather";

export type TripSettings = {
  /** Whether booking emails and the calendar are read. */
  enabled: boolean;
  timezone: string;
  checkedAt: string | null;
  error: string | null;
};

const CHECK_EVERY_MS = 30 * 60_000;
const FLIGHTS_EVERY_MS = 10 * 60_000;
const WEATHER_EVERY_MS = 6 * 60 * 60_000;

const SUBJECTS = [
  "itinerary",
  "eticket",
  '"e-ticket"',
  '"boarding pass"',
  "reservation",
  '"booking confirmation"',
  '"booking confirmed"',
  '"your booking"',
  '"trip confirmation"',
  '"flight confirmation"',
  '"your flight"',
  '"flight change"',
  '"your trip"',
  '"your stay"',
  '"hotel confirmation"',
  '"travel confirmation"',
  '"rental confirmation"',
  '"boarding document"',
  '"mobile pass"',
  "baggage",
  '"checked bag"',
  '"bag receipt"',
];
const QUERY = `newer_than:270d -in:sent -category:promotions {${SUBJECTS.map((s) => `subject:${s}`).join(" ")}}`;

const SYSTEM = `You read one email and list the travel bookings in it, for someone who keeps their trips in order.
Answer with one JSON object and nothing else:
{"bookings": [{"kind": "flight" | "train" | "bus" | "boat" | "car" | "stay" | "food" | "activity", "status": "booked" | "changed" | "cancelled", "title": "...", "start": "2027-06-02T14:05", "end": "2027-06-02T16:40", "from": "...", "to": "...", "place": "...", "city": "...", "confirmation": "...", "details": "..."}]}
- Only what is booked for this person. Answer {"bookings": []} for adverts, offers, receipts, surveys and anything that isn't a booking.
- One entry for each flight or train, so a return trip is two. For a stay, start is check-in and end is check-out.
- title is the flight or train number, the hotel, the restaurant or the activity. from and to are cities.
- place is the address or the place's name. city is the city it's in, or the city a flight goes to.
- Times are as the email writes them. Leave the time off when there's none, as 2027-06-02. Work out the year from when the email was sent.
- details is anything else worth having: seat, terminal, room, how many people.
- Leave out anything the email doesn't say. Never make up a number, a time or a date.`;

const text = z.string().trim().max(500).nullish();
const answerSchema = z.object({
  bookings: z
    .array(
      z.object({
        kind: z.enum(["flight", "train", "bus", "boat", "car", "stay", "food", "activity"]),
        status: z.enum(["booked", "changed", "cancelled"]).catch("booked"),
        title: text,
        start: text,
        end: text,
        from: text,
        to: text,
        place: text,
        city: text,
        confirmation: text,
        details: text,
      }),
    )
    .max(12),
});

/** The bookings an email tells of, less what the model made up. */
async function readEmail({ client, message }: NewMail, timezone: string): Promise<MailBooking[]> {
  const answer = answerSchema.safeParse(await askAboutEmail(message, timezone, SYSTEM));
  if (!answer.success) return [];
  const email = `${header(message, "Subject")} ${bodyText(message)}`;
  const squeeze = (value: string) => value.replace(/[^a-z0-9]/gi, "").toLowerCase();
  const words = (value?: string | null) =>
    value && !/^(n\/a|none|null|unknown|tbd)$/i.test(value) ? value : undefined;
  const today = isoDate(localParts(Date.now(), timezone));
  const sentOn = isoDate(localParts(Date.parse(timestampOf(message)), timezone));

  /** A time as the ticket has it, if the email gives that day; its hour only if it gives that. */
  const when = (value?: string | null) => {
    const [, givenYear, month, day, hour, minute] =
      /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d))?/.exec(value ?? "") ?? [];
    if (!day || !new RegExp(`(^|\\D)0?${Number(day)}(\\D|$)`).test(email)) return undefined;
    // With no year in the email, it's the first such day after it was sent, whatever the model says.
    let date = `${givenYear}-${month}-${day}`;
    if (!email.includes(givenYear!)) {
      date = `${sentOn.slice(0, 4)}-${month}-${day}`;
      if (date < sentOn) date = `${Number(sentOn.slice(0, 4)) + 1}-${month}-${day}`;
    }
    if (!hour) return date;
    const clock = new RegExp(
      `(^|\\D)0?(${Number(hour)}|${Number(hour) % 12 || 12})[:.h]?${minute}`,
    );
    const onTheHour = new RegExp(`(^|\\D)${Number(hour) % 12 || 12} ?[ap]\\.?m`, "i");
    const stated = clock.test(email) || (minute === "00" && onTheHour.test(email));
    return stated ? `${date}T${hour}:${minute}` : date;
  };

  return answer.data.bookings.flatMap((found) => {
    const start = when(found.start);
    const end = when(found.end);
    const cancelled = found.status === "cancelled";
    const confirmation = words(found.confirmation);
    const isReal =
      confirmation && confirmation.length > 3 && squeeze(email).includes(squeeze(confirmation));
    // A trip that's over is only history.
    if (!start || (end ?? start) < today) return [];
    const travels = ["flight", "train", "bus", "boat"].includes(found.kind);
    return [
      {
        kind: found.kind,
        title: words(found.title) ?? words(found.place) ?? "Booking",
        start,
        end: end && end >= start ? end : undefined,
        // Small models fill these in for everything, so each kind keeps only what it has.
        from: travels ? words(found.from) : undefined,
        to: travels ? words(found.to) : undefined,
        place: travels ? undefined : words(found.place),
        city: travels ? undefined : (words(found.city) ?? words(found.to)),
        confirmation: isReal ? confirmation : undefined,
        details: words(found.details),
        account: client.account.email,
        threadId: message.threadId,
        cancelled,
      },
    ];
  });
}

/** Tells the owner about a flight or train a day before it goes, once. */
async function tellOfTravel(db: Db, timezone: string): Promise<void> {
  for (const trip of await listTrips(db)) {
    for (const booking of trip.bookings) {
      if (!["flight", "train", "boat"].includes(booking.kind)) continue;
      if (!booking.start.includes("T")) continue;
      const left = parseWhen(booking.start, timezone).ms - Date.now();
      if (left < 0 || left > DAY_MS) continue;
      const claimed = await run(
        db,
        "UPDATE trip_bookings SET notified = 1 WHERE id = ? AND notified = 0",
        [booking.id],
      );
      if (!claimed) continue;
      const doubt = trip.questions.some((question) => question.bookingId === booking.id);
      const route = booking.from && booking.to ? `, ${booking.from} to ${booking.to}` : "";
      await sendPush(db, {
        title: `${trip.title}: ${booking.title} soon`,
        body: `Leaves at ${booking.start.slice(11)} on ${booking.start.slice(0, 10)}${route}.${booking.kind === "flight" ? " Check-in is usually open by now." : ""}${doubt ? " Check the time first: your calendar says something else." : ""}`,
        url: `/trips/${trip.id}/today`,
        tag: booking.id,
      });
    }
  }
}

let looking: Promise<void> | undefined;

/** Reads the booking emails that came since the last look, then the calendar. One look at a time. */
export function checkTrips(db: Db): Promise<void> {
  looking ??= (async () => {
    const settings = await getSetting<TripSettings>(db, SETTING.trips);
    if (!settings?.enabled) return;
    let error: string | null = null;
    try {
      const { mail, problems } = await unreadMail(db, "trip_emails", QUERY);
      for (const item of mail) {
        const bookings = await readEmail(item, settings.timezone);
        await fileBookings(db, services().config.dataDir, bookings);
        await keepFromEmail(db, services().config.dataDir, item);
        await run(db, "INSERT OR IGNORE INTO trip_emails (id) VALUES (?)", [item.key]);
      }
      problems.push(...(await checkCalendar(db, services().config.dataDir, settings.timezone)));
      if (problems.length) error = problems.join(" ");
    } catch (problem) {
      error = googleErrorMessage(problem);
    }
    // Read again, as the owner may have switched it off meanwhile.
    const latest = (await getSetting<TripSettings>(db, SETTING.trips)) ?? settings;
    await setSetting(db, SETTING.trips, {
      ...latest,
      checkedAt: new Date().toISOString(),
      error,
    });
  })().finally(() => {
    looking = undefined;
  });
  return looking;
}

/** What needs doing for trips now and then: new bookings, travel coming up, and the weather. */
export async function lookAfterTrips(db: Db): Promise<void> {
  await checkTrips(db);
  const settings = await getSetting<TripSettings>(db, SETTING.trips);
  await tellOfTravel(db, settings?.timezone ?? "UTC");
  const soon = new Date(Date.now() + FORECAST_DAYS * DAY_MS).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  for (const trip of await listTrips(db)) {
    const { weather } = trip.page;
    if (!weather || trip.startsOn > soon || trip.endsOn < today) continue;
    if (Date.parse(weather.checkedAt) > Date.now() - WEATHER_EVERY_MS) continue;
    await refreshWeather(db, trip);
  }
}

export function startTrips(db: Db): void {
  const check = () =>
    void lookAfterTrips(db).catch((error) =>
      console.error("[alfred] couldn't look after the trips:", error),
    );
  setInterval(check, CHECK_EVERY_MS).unref();
  check();

  // FlightAware charges for each look, so a flight is looked at every half hour from a day before,
  // and every ten minutes in its last four hours.
  let looks = 0;
  const checkFlights = () => {
    const hoursAhead = looks++ % 3 === 0 ? 24 : 4;
    void tellOfChanges(db, hoursAhead).catch((error) =>
      console.error("[alfred] couldn't check the flights:", error),
    );
  };
  setInterval(checkFlights, FLIGHTS_EVERY_MS).unref();
  checkFlights();
}
