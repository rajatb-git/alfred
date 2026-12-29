import { addDays, DAY_MS, isoDate, localParts, parseIsoDate, weekdayOf } from "./zoned-time";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY =
  /\b(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|saturday|sunday)s?\b/gi;
const NUMBERS =
  "one two three four five six seven eight nine ten eleven twelve fifteen twenty thirty forty ninety";
const VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 15, 20, 30, 40, 90];
const N = `\\d{1,3}|${NUMBERS.replaceAll(" ", "|")}`;
const HALF_DAY = 12 * 60;

const numberOf = (word: string) =>
  /^\d/.test(word) ? Number(word) : VALUES[NUMBERS.split(" ").indexOf(word)]!;

/** The days of the week that are named, 0 for Sunday. */
export const weekdaysIn = (text: string): number[] =>
  [...text.matchAll(DAY)].map(([word]) =>
    DAYS.findIndex((day) => day.toLowerCase().startsWith(word.toLowerCase().slice(0, 3))),
  );

/** The times in what was said, in minutes after midnight. "At 5" can be either half of the day. */
function timesIn(said: string): number[] {
  const times: number[] = [];
  const add = (hour: number, minute: number, half?: string) => {
    if (hour > 24 || minute > 59) return;
    const at = (hour % 24) * 60 + minute;
    if (half) times.push((at % HALF_DAY) + (half.startsWith("p") ? HALF_DAY : 0));
    else times.push(at, ...(hour >= 1 && hour <= 12 ? [(at + HALF_DAY) % (2 * HALF_DAY)] : []));
  };
  const half = "\\s*([ap])\\.?m\\b";
  for (const [, h, m, ap] of said.matchAll(RegExp(`\\b(\\d{1,2})[:.](\\d\\d)(?:${half})?`, "g"))) {
    add(Number(h), Number(m), ap);
  }
  for (const [, h, ap] of said.matchAll(RegExp(`(?<![:.\\d])\\b(${N})${half}`, "g"))) {
    add(numberOf(h!), 0, ap);
  }
  const past = `\\b(half|quarter|${N})\\s+(?:minutes?\\s+)?(past|to|after)\\s+(${N})\\b(?:${half})?`;
  for (const [, part, way, h, ap] of said.matchAll(RegExp(past, "g"))) {
    const minutes = part === "half" ? 30 : part === "quarter" ? 15 : numberOf(part!);
    if (way === "to") add(numberOf(h!) - 1 || 12, 60 - minutes, ap);
    else add(numberOf(h!), minutes, ap);
  }
  const plain = `\\b(?:at|by|around|until|till|since|before|after)\\s+(${N})\\b(?!\\s*(?:[:.]\\d|[ap]\\.?m\\b|\\w*\\s*(?:past|to)\\s|hours?|hrs?|min))`;
  for (const [, h] of said.matchAll(RegExp(plain, "g"))) add(numberOf(h!), 0);
  for (const [, h] of said.matchAll(RegExp(`\\b(${N})\\s*o'?clock`, "g"))) add(numberOf(h!), 0);
  if (/\bnoon\b/.test(said)) times.push(HALF_DAY);
  if (/\bmidnight\b/.test(said)) times.push(0);
  return times;
}

/** "4 hours", "an hour and a half" and "half an hour", in minutes. */
const spansIn = (said: string): number[] =>
  [
    ...said.matchAll(
      RegExp(
        `\\b(half an|an?|${N})\\s*(hours?|hrs?|minutes?|mins?)\\b(\\s+and\\s+a\\s+half)?`,
        "g",
      ),
    ),
  ].map(([, count, unit, more]) => {
    const whole = count === "half an" ? 0.5 : /^an?$/.test(count!) ? 1 : numberOf(count!);
    return Math.round((whole + (more ? 0.5 : 0)) * (unit!.startsWith("h") ? 60 : 1));
  });

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/**
 * What doesn't fit between what the owner said and the day and time a model made of it, as
 * 2026-12-31T16:00, or nothing. A small model gets a weekday or a sum wrong and is sure of it.
 */
export function unlikeSaid(
  asked: string,
  at: string,
  now: number,
  timezone: string,
): string | undefined {
  const said = asked.toLowerCase().replace(/[’]/g, "'");
  const today = localParts(now, timezone);
  const date = parseIsoDate(at.slice(0, 10));
  if (!date) return undefined;

  const leftOut = daysLeftOut(said);
  const named = weekdaysIn(said).filter((day) => !leftOut.includes(day));
  const isTomorrow = /\btomorrow\b/.test(said);
  const isToday = /\b(today|tonight|this (morning|afternoon|evening))\b/.test(said);
  const hasDate =
    /\b\d{1,2}(st|nd|rd|th)\b|\b\d{1,2}\/\d{1,2}\b|\b(jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*\.? \d|\b\d{1,2} (jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)/.test(
      said,
    );
  if (!hasDate && (named.length || isTomorrow || isToday)) {
    const daysOn = Math.round((Date.parse(isoDate(date)) - Date.parse(isoDate(today))) / DAY_MS);
    // At 2 AM, "tomorrow" is often the day that has begun, and "tonight" runs past midnight.
    const isNight = today.hour < 5 || Number(at.slice(11, 13)) < 5;
    const fits =
      named.includes(weekdayOf(date)) ||
      (isTomorrow && (daysOn === 1 || (isNight && daysOn === 0))) ||
      (isToday && (daysOn === 0 || (isNight && daysOn === 1)));
    if (!fits) {
      const right = named.length
        ? addDays(today, (named[0]! - weekdayOf(today) + 7) % 7 || 7)
        : addDays(today, isTomorrow ? 1 : 0);
      const word = named.length ? DAYS[named[0]!] : isTomorrow ? "tomorrow" : "today";
      return `They said ${word}, which is ${isoDate(right)}. ${isoDate(date)} is a ${DAYS[weekdayOf(date)]}.`;
    }
  }

  const times = timesIn(said);
  const spans = spansIn(said);
  // "Remind me tonight about the 3 PM meeting" is about another time than the one it names.
  const isVague = /\b(tonight|morning|afternoon|evening|lunch|dinner|breakfast|bed|later)\b/;
  if (!times.length || at.length < 16 || (!spans.length && isVague.test(said))) return undefined;
  const wanted = Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16));
  const wrap = (minutes: number) => (minutes + 4 * HALF_DAY) % (2 * HALF_DAY);
  const counted = times.flatMap((time) => spans.map((span) => wrap(time + span)));
  const before = times.flatMap((time) => spans.map((span) => wrap(time - span)));
  const minuteNow = today.hour * 60 + today.minute;
  const fromNow = /\b(in|within) (about |around )?(half|an?|\d|[a-z]+ (hour|min))|from now\b/.test(
    said,
  )
    ? spans.map((span) => wrap(minuteNow + span))
    : [];
  if (
    [...times, ...counted, ...before].includes(wanted) ||
    fromNow.some((time) => Math.abs(time - wanted) <= 3)
  ) {
    return undefined;
  }
  const next = (counted.length ? counted : times)
    .toSorted((a, b) => wrap(a - minuteNow) - wrap(b - minuteNow))
    .slice(0, 1);
  return `${clock(wanted)} doesn't fit the times they gave. Counted from those it's ${clock(next[0]!)}.`;
}

/**
 * The days a repeating reminder leaves out: "every weekday except Thursday", or "but not on the
 * days I'm in court, which is Thursdays".
 */
export const daysLeftOut = (said: string): number[] =>
  weekdaysIn(/\b(except|but not|not on|other than|apart from)\b([^.!?]*)/i.exec(said)?.[2] ?? "");
