import type { DayNotice } from "@alfred/shared";
import type { Db } from "../db/client";
import { listAccounts } from "../google/accounts";
import { listEvents } from "../google/calendar/tools";
import { googleErrorMessage } from "../google/client";
import { getHome } from "../home/connection";
import { sendPush } from "../push/push";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { listTrips, TRAVEL } from "../trips/store";
import { driveNow } from "../trips/traffic";

type SavedLeave = {
  enabled: boolean;
  timezone: string;
  /** The events the owner has been told to leave for. */
  told: string[];
  error: string | null;
};

const MINUTE_MS = 60_000;
const CHECK_EVERY_MS = 5 * MINUTE_MS;
/** Nobody drives farther than this to something in their calendar without planning it. */
const AHEAD_MS = 3 * 60 * MINUTE_MS;
const FARTHEST_MILES = 150;
/** To park and walk in. */
const SPARE_MINUTES = 5;
/** How long before it's time the owner is told. */
const WARN_MS = 15 * MINUTE_MS;

/**
 * Whether a location is an address Google Maps can find, such as "12 Oak St, Austin". "Room 2, 3rd
 * floor" or a video link would give a drive to somewhere else.
 */
const isAddress = (location = "") =>
  /\p{L}.*,|\d+\s+\p{L}+\s+\p{L}+/u.test(location) &&
  !/^(https?|room|conference|floor|suite|desk|zoom|teams|microsoft|google meet|webex|online|virtual|phone|call|tbd)\b/i.test(
    location.trim(),
  );

/** When to look at each event's drive again. Google counts each look. */
const nextLook = new Map<string, number>();

/** Notifies the owner when it's nearly time to leave for something in their calendar. */
export async function tellToLeave(db: Db): Promise<void> {
  const saved = await getSetting<SavedLeave>(db, SETTING.leave);
  if (!saved?.enabled) return;
  const now = Date.now();
  const told = [...saved.told];
  let error: string | null = null;
  try {
    const { events, errors } = await listEvents(
      { timeMin: new Date(now).toISOString(), timeMax: new Date(now + AHEAD_MS).toISOString() },
      { timeZone: saved.timezone, now },
    );
    if (errors?.length) error = errors[0]!.error;
    // Travel has its own page, which also counts the time at the airport.
    const travel = (await listTrips(db)).flatMap((trip) =>
      trip.bookings.filter(({ kind }) => TRAVEL.has(kind)).map(({ calendar }) => calendar),
    );
    for (const event of events) {
      const starts = Date.parse(event.startIso);
      const key = `${event.id} ${event.startIso}`;
      if (event.allDay || starts <= now || event.myResponse === "declined") continue;
      if (!isAddress(event.location) || (event.htmlLink && travel.includes(event.htmlLink)))
        continue;
      if (told.includes(key) || (nextLook.get(key) ?? 0) > now) continue;

      const drive = await driveNow(db, { name: event.title, address: event.location });
      if (drive.minutes === undefined) {
        error = drive.note ?? null;
        nextLook.set(key, now + WARN_MS);
        continue;
      }
      const leaveAt = starts - (drive.minutes + SPARE_MINUTES) * MINUTE_MS;
      const left = leaveAt - now;
      // Traffic changes, so it's looked at more often as the time comes.
      nextLook.set(key, now + Math.max(CHECK_EVERY_MS, left / 2 - WARN_MS / 2));
      // They're there already, or it's another place with the same name.
      if (!drive.miles || (drive.miles ?? 0) > FARTHEST_MILES || left > WARN_MS) continue;

      const time = (ms: number) =>
        new Date(ms).toLocaleTimeString("en-US", {
          timeZone: saved.timezone,
          hour: "numeric",
          minute: "2-digit",
        });
      const extra = drive.minutes - (drive.clearMinutes ?? drive.minutes);
      await sendPush(db, {
        title: `${left > MINUTE_MS ? `Leave by ${time(leaveAt)}` : "Leave now"} for ${event.title}`,
        body: `${drive.minutes} minutes by car${extra >= 5 ? `, ${extra} more than usual` : ""}. It starts at ${time(starts)}. Tap for the way there.`,
        url: drive.navigateUrl,
        tag: `leave-${event.id}`,
      });
      told.push(key);
    }
  } catch (problem) {
    error = googleErrorMessage(problem);
  }
  // Read again, as the owner may have switched it off meanwhile.
  const latest = (await getSetting<SavedLeave>(db, SETTING.leave)) ?? saved;
  await setSetting(db, SETTING.leave, { ...latest, told: told.slice(-50), error });
}

/** Switches it on or off. Gives back what has to be set up first, if anything. */
export async function switchLeave(
  db: Db,
  enabled: boolean,
  timezone: string,
): Promise<string | undefined> {
  if (enabled) {
    if (!(await listAccounts(db)).length) {
      return "Connect a Google account in Settings, Accounts first, for your calendar.";
    }
    const missing = [
      !(await getHome(db)) && "connect Home Assistant, so Alfred knows where you are",
      !(await getSetting(db, SETTING.googleMaps)) && "add a Google Maps key, for the traffic",
    ].filter(Boolean);
    if (missing.length) return `In Settings, Connections, first ${missing.join(", and ")}.`;
  }
  const saved = await getSetting<SavedLeave>(db, SETTING.leave);
  await setSetting(db, SETTING.leave, { told: [], ...saved, enabled, timezone, error: null });
  return undefined;
}

export async function leaveState(db: Db): Promise<DayNotice> {
  const saved = await getSetting<SavedLeave>(db, SETTING.leave);
  return { enabled: saved?.enabled ?? false, error: (saved?.enabled && saved.error) || null };
}

export function startLeaving(db: Db): void {
  setInterval(() => {
    void tellToLeave(db).catch((error) =>
      console.error("[alfred] couldn't check when to leave:", error),
    );
  }, CHECK_EVERY_MS).unref();
}
