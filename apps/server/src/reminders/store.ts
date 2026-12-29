import type { ReminderRecord, RepeatUnit } from "@alfred/shared";
import { all, type Db, one, run } from "../db/client";
import { newId, nowIso } from "../lib/ids";
import { addDays, addUnits, parseIsoDate, weekdayOf, zonedToUtc } from "../lib/zoned-time";

type Row = {
  id: string;
  text: string;
  starts: string;
  timezone: string;
  every: number | null;
  unit: RepeatUnit | null;
  days: string | null;
  next_at: string;
};

export type NewReminder = {
  text: string;
  /** The first time, on the owner's clock, as 2026-12-22T18:00. */
  starts: string;
  timezone: string;
  every?: number;
  unit?: RepeatUnit;
  /** The days of the week it comes on, 0 for Sunday, with `unit: "day"`. */
  days?: number[];
};

const daysOf = ({ days }: Row) => (days ? days.split(",").map(Number) : undefined);

const toRecord = (row: Row): ReminderRecord => ({
  id: row.id,
  text: row.text,
  ...(row.unit ? { every: Number(row.every), unit: row.unit } : {}),
  ...(row.days ? { days: daysOf(row) } : {}),
  starts: row.starts,
  nextAt: row.next_at,
  timezone: row.timezone,
});

/** The first time after `after` that a reminder comes round, or null when it won't again. */
export function nextTime(reminder: Omit<NewReminder, "text">, after: Date): Date | null {
  const { starts, timezone, every = 1, unit } = reminder;
  const days = reminder.days ?? (unit === "weekday" ? [1, 2, 3, 4, 5] : undefined);
  const first = parseIsoDate(starts.slice(0, 10))!;
  const [hour, minute] = starts.slice(11).split(":").map(Number);
  // Counted from the first time, so the 31st stays the 31st after a shorter month.
  for (let i = 0; i < 100_000; i++) {
    const day =
      unit === "weekday" ? addDays(first, i) : unit ? addUnits(first, i * every, unit) : first;
    const at = new Date(zonedToUtc({ ...day, hour, minute }, timezone));
    const skip = days && !days.includes(weekdayOf(day));
    if (at > after && !skip) return at;
    if (!unit) return null;
  }
  return null;
}

export async function listReminders(db: Db): Promise<ReminderRecord[]> {
  return (await all<Row>(db, "SELECT * FROM reminders ORDER BY next_at")).map(toRecord);
}

/**
 * Adds a reminder, or changes the one with this id; undefined when its time has passed and it
 * doesn't repeat, and then nothing has changed.
 */
export async function addReminder(
  db: Db,
  input: NewReminder,
  id = newId("rem", 8),
): Promise<ReminderRecord | undefined> {
  const next = nextTime(input, new Date());
  if (!next) return undefined;
  await run(
    db,
    `INSERT OR REPLACE INTO reminders (id, text, starts, timezone, every, unit, days, next_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.text,
      input.starts,
      input.timezone,
      input.unit ? (input.every ?? 1) : null,
      input.unit ?? null,
      input.days?.join(",") ?? null,
      next.toISOString(),
      nowIso(),
    ],
  );
  return toRecord((await one<Row>(db, "SELECT * FROM reminders WHERE id = ?", [id]))!);
}

export const hasReminder = async (db: Db, id: string): Promise<boolean> =>
  Boolean(await one(db, "SELECT id FROM reminders WHERE id = ?", [id]));

export async function removeReminder(db: Db, id: string): Promise<boolean> {
  return (await run(db, "DELETE FROM reminders WHERE id = ?", [id])) > 0;
}

/**
 * The reminders whose time has come, each moved on to its next time or removed. One missed while
 * Alfred was off comes once, however many times it would have.
 */
export async function takeDueReminders(db: Db, now: Date): Promise<ReminderRecord[]> {
  const due = await all<Row>(db, "SELECT * FROM reminders WHERE next_at <= ?", [now.toISOString()]);
  for (const row of due) {
    const { starts, timezone } = row;
    const next = nextTime(
      {
        starts,
        timezone,
        every: row.every ?? undefined,
        unit: row.unit ?? undefined,
        days: daysOf(row),
      },
      now,
    );
    if (next) {
      await run(db, "UPDATE reminders SET next_at = ? WHERE id = ?", [next.toISOString(), row.id]);
    } else await removeReminder(db, row.id);
  }
  return due.map(toRecord);
}
