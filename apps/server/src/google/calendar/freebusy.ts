import { addDays, type LocalDate, localParts, weekdayOf, zonedToUtc } from "../../lib/zoned-time";

/** A span of time in epoch milliseconds, end exclusive. */
export type Interval = { start: number; end: number };

/** Working hours in the owner's zone; days are 0 (Sunday) to 6. */
export type WorkingHours = { start: string; end: string; days: number[] };

export const DEFAULT_WORKING_HOURS: WorkingHours = {
  start: "09:00",
  end: "18:00",
  days: [1, 2, 3, 4, 5],
};
const STEP_MS = 15 * 60_000;

export class FreeTimeError extends Error {}

/** Sorts and joins busy spans that overlap or touch. */
export function mergeBusy(intervals: Interval[]): Interval[] {
  const sorted = intervals.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
  const merged: Interval[] = [];
  for (const interval of sorted) {
    const last = merged.at(-1);
    if (last && interval.start <= last.end) last.end = Math.max(last.end, interval.end);
    else merged.push({ ...interval });
  }
  return merged;
}

function clock(text: string): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  const hour = Number(match?.[1]);
  const minute = Number(match?.[2]);
  if (!match || hour > 24 || minute > 59 || (hour === 24 && minute > 0)) {
    throw new FreeTimeError(
      `"${text}" isn't a time of day. Use 24-hour times like 09:00 or 17:30.`,
    );
  }
  return { hour, minute };
}

/** The stretches of the range that fall inside working hours, day by day in the owner's zone. */
export function workingWindows(
  range: Interval,
  hours: WorkingHours | null,
  timeZone: string,
): Interval[] {
  if (!hours) return range.end > range.start ? [range] : [];
  const from = clock(hours.start);
  const to = clock(hours.end);
  if (to.hour * 60 + to.minute <= from.hour * 60 + from.minute) {
    throw new FreeTimeError("Working hours have to end after they start on the same day.");
  }
  const first = localParts(range.start, timeZone);
  let day: LocalDate = { year: first.year, month: first.month, day: first.day };
  const windows: Interval[] = [];
  // A year of days at most, so a careless range can't spin for ever.
  for (let n = 0; n < 370 && zonedToUtc(day, timeZone) < range.end; n++) {
    if (hours.days.includes(weekdayOf(day))) {
      const start = Math.max(zonedToUtc({ ...day, ...from }, timeZone), range.start);
      const end = Math.min(zonedToUtc({ ...day, ...to }, timeZone), range.end);
      if (end > start) windows.push({ start, end });
    }
    day = addDays(day, 1);
  }
  return windows;
}

/**
 * Free stretches at least `durationMs` long, inside working hours and outside every busy
 * span. Each starts on a quarter hour, so a free stretch never begins at 10:07.
 */
export function freeSlots(
  busy: Interval[],
  range: Interval,
  durationMs: number,
  hours: WorkingHours | null,
  timeZone: string,
): Interval[] {
  const merged = mergeBusy(busy);
  const slots: Interval[] = [];
  const keep = (from: number, end: number) => {
    const start = Math.ceil(from / STEP_MS) * STEP_MS;
    if (end - start >= durationMs) slots.push({ start, end });
  };
  for (const window of workingWindows(range, hours, timeZone)) {
    let cursor = window.start;
    for (const span of merged) {
      if (span.end <= cursor) continue;
      if (span.start >= window.end) break;
      if (span.start > cursor) keep(cursor, span.start);
      cursor = Math.max(cursor, span.end);
      if (cursor >= window.end) break;
    }
    if (cursor < window.end) keep(cursor, window.end);
  }
  return slots;
}
