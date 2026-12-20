import type { ScheduleInput, ScheduleRecord, ScheduleRepeat } from "@alfred/shared";
import { Cron } from "croner";
import { all, type Db, one, run } from "../db/client";
import { newId, nowIso } from "../lib/ids";

type ScheduleRow = {
  id: string;
  name: string;
  prompt: string;
  repeat: ScheduleRepeat;
  time: string;
  weekday: number;
  timezone: string;
  enabled: number;
  next_run_at: string | null;
  last_run_at: string | null;
  last_chat_id: string | null;
  last_error: string | null;
  only_when_needed: number;
  last_quiet: number;
};

const toRecord = (row: ScheduleRow): ScheduleRecord => ({
  id: row.id,
  name: row.name,
  prompt: row.prompt,
  repeat: row.repeat,
  time: row.time,
  weekday: Number(row.weekday),
  timezone: row.timezone,
  enabled: Boolean(row.enabled),
  nextRunAt: row.next_run_at,
  lastRunAt: row.last_run_at,
  lastChatId: row.last_chat_id,
  lastError: row.last_error,
  onlyWhenNeeded: Boolean(row.only_when_needed),
  lastQuiet: Boolean(row.last_quiet),
});

/** When a schedule next runs after `after`, in its own time zone. */
export function nextRunAfter(schedule: ScheduleInput, after: Date): Date | null {
  const [hour, minute] = schedule.time.split(":").map(Number);
  const days = { day: "*", weekdays: "1-5", week: String(schedule.weekday), hour: "*" };
  const pattern =
    schedule.repeat === "hour"
      ? `${minute} * * * *`
      : `${minute} ${hour} * * ${days[schedule.repeat]}`;
  return new Cron(pattern, { timezone: schedule.timezone }).nextRun(after);
}

const nextRunAt = (input: ScheduleInput) =>
  input.enabled ? (nextRunAfter(input, new Date())?.toISOString() ?? null) : null;

export async function listSchedules(db: Db): Promise<ScheduleRecord[]> {
  const rows = await all<ScheduleRow>(db, "SELECT * FROM schedules ORDER BY created_at ASC");
  return rows.map(toRecord);
}

export async function getSchedule(db: Db, id: string): Promise<ScheduleRecord | undefined> {
  const row = await one<ScheduleRow>(db, "SELECT * FROM schedules WHERE id = ?", [id]);
  return row ? toRecord(row) : undefined;
}

export async function createSchedule(db: Db, input: ScheduleInput): Promise<ScheduleRecord> {
  const id = newId("sch");
  await run(
    db,
    `INSERT INTO schedules (id, name, prompt, repeat, time, weekday, timezone, enabled, next_run_at,
       only_when_needed, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.name,
      input.prompt,
      input.repeat,
      input.time,
      input.weekday,
      input.timezone,
      input.enabled ? 1 : 0,
      nextRunAt(input),
      input.onlyWhenNeeded ? 1 : 0,
      nowIso(),
    ],
  );
  return (await getSchedule(db, id))!;
}

export async function updateSchedule(
  db: Db,
  id: string,
  input: ScheduleInput,
): Promise<ScheduleRecord | undefined> {
  const changed = await run(
    db,
    `UPDATE schedules SET name = ?, prompt = ?, repeat = ?, time = ?, weekday = ?, timezone = ?,
       enabled = ?, next_run_at = ?, only_when_needed = ? WHERE id = ?`,
    [
      input.name,
      input.prompt,
      input.repeat,
      input.time,
      input.weekday,
      input.timezone,
      input.enabled ? 1 : 0,
      nextRunAt(input),
      input.onlyWhenNeeded ? 1 : 0,
      id,
    ],
  );
  return changed ? getSchedule(db, id) : undefined;
}

export async function deleteSchedule(db: Db, id: string): Promise<boolean> {
  return (await run(db, "DELETE FROM schedules WHERE id = ?", [id])) > 0;
}

/** The schedules whose time has come. One missed while Alfred was off runs once when it's back. */
export async function dueSchedules(db: Db, now: Date): Promise<ScheduleRecord[]> {
  const rows = await all<ScheduleRow>(
    db,
    "SELECT * FROM schedules WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?",
    [now.toISOString()],
  );
  return rows.map(toRecord);
}

/** Notes a run starting, and moves the schedule on to its next time. */
export async function markStarted(db: Db, schedule: ScheduleRecord, chatId: string): Promise<void> {
  await run(
    db,
    `UPDATE schedules SET last_run_at = ?, last_chat_id = ?, last_error = NULL, last_quiet = 0,
       next_run_at = ? WHERE id = ?`,
    [nowIso(), chatId, nextRunAt(schedule), schedule.id],
  );
}

export async function markQuiet(db: Db, id: string): Promise<void> {
  await run(db, "UPDATE schedules SET last_quiet = 1 WHERE id = ?", [id]);
}

export async function markFailed(db: Db, id: string, error: string): Promise<void> {
  await run(db, "UPDATE schedules SET last_error = ? WHERE id = ?", [error, id]);
}
