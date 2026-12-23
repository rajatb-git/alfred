/**
 * Wall-clock arithmetic in a named time zone, using only Intl. Enough for working hours,
 * all-day events and reading times like "2026-12-21T14:00" the way the owner means them.
 */

export type LocalDate = { year: number; month: number; day: number };
type LocalParts = LocalDate & {
  hour: number;
  minute: number;
  second: number;
  weekday: number;
};

const MINUTE = 60_000;
export const DAY_MS = 24 * 60 * MINUTE;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const formatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

export function localParts(ms: number, timeZone: string): LocalParts {
  const parts: Record<string, string> = {};
  for (const part of partsFormatter(timeZone).formatToParts(new Date(ms)))
    parts[part.type] = part.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAYS.indexOf(parts.weekday ?? ""),
  };
}

/** How far the zone's wall clock is ahead of UTC at this instant. */
function offsetAt(ms: number, timeZone: string): number {
  const p = localParts(ms, timeZone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(ms / 1000) * 1000;
}

/**
 * The instant a wall-clock time happens in a zone. A time skipped by a clock change
 * lands just after it; a repeated time takes its first occurrence.
 */
export function zonedToUtc(
  time: LocalDate & { hour?: number; minute?: number; second?: number },
  timeZone: string,
): number {
  const wall = Date.UTC(
    time.year,
    time.month - 1,
    time.day,
    time.hour ?? 0,
    time.minute ?? 0,
    time.second ?? 0,
  );
  // Clock changes are hours apart, so the offsets half a day either side cover every case.
  const before = wall - offsetAt(wall - DAY_MS / 2, timeZone);
  const after = wall - offsetAt(wall + DAY_MS / 2, timeZone);
  const valid = [before, after].filter((ms) => ms + offsetAt(ms, timeZone) === wall);
  // Nothing reads back in a skipped hour: keep the old offset, which lands after the gap.
  return valid.length ? Math.min(...valid) : before;
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** A date some days, weeks, months or years on. January 31 and a month is the end of February. */
export function addUnits(
  date: LocalDate,
  count: number,
  unit: "day" | "week" | "month" | "year",
): LocalDate {
  if (unit === "day") return addDays(date, count);
  if (unit === "week") return addDays(date, count * 7);
  const months = date.month - 1 + count * (unit === "year" ? 12 : 1);
  const first = {
    year: date.year + Math.floor(months / 12),
    month: (((months % 12) + 12) % 12) + 1,
  };
  const lastDay = new Date(Date.UTC(first.year, first.month, 0)).getUTCDate();
  return { ...first, day: Math.min(date.day, lastDay) };
}

export const weekdayOf = (date: LocalDate): number =>
  new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();

export const isoDate = (date: LocalDate): string =>
  `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;

export function parseIsoDate(text: string): LocalDate | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return undefined;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

export class WhenError extends Error {}

export type When = { ms: number; date?: LocalDate };

/**
 * Reads a time the way the owner means it: "2026-12-21" is that day in their zone,
 * "2026-12-21T14:00" is that wall-clock time there, and anything with an offset is exact.
 */
export function parseWhen(text: string, timeZone: string): When {
  const trimmed = text.trim();
  const date = parseIsoDate(trimmed);
  if (date) return { ms: zonedToUtc(date, timeZone), date };
  const local = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(trimmed);
  if (local) {
    const [, year, month, day, hour, minute, second] = local.map(Number) as number[];
    return {
      ms: zonedToUtc(
        { year: year!, month: month!, day: day!, hour, minute, second: second || 0 },
        timeZone,
      ),
    };
  }
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) {
    throw new WhenError(
      `"${text}" isn't a date or time Alfred can read. Use a form like 2026-12-21T14:00.`,
    );
  }
  return { ms };
}

const stampFormatters = new Map<string, Intl.DateTimeFormat>();

function stampFormatter(timeZone: string, withTime: boolean) {
  const key = `${timeZone}|${withTime}`;
  let formatter = stampFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      ...(withTime ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}),
    });
    stampFormatters.set(key, formatter);
  }
  return formatter;
}

/** "Sat 19 Dec 2026, 09:14" in the owner's zone. */
export function localStamp(value: string | number, timeZone: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return stampFormatter(timeZone, true)
    .format(date)
    .replace(/^(\w{3}),/, "$1");
}

/** "Sun 20 Dec 2026", for all-day events. */
export function localDay(date: LocalDate): string {
  return stampFormatter("UTC", false)
    .format(new Date(Date.UTC(date.year, date.month - 1, date.day)))
    .replace(/^(\w{3}),/, "$1");
}
