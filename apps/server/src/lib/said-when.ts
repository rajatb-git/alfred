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

/** "On Thursday" and "Thursday at 4" say when. "For Thursday" and "Thursday's lesson" say what about. */
const ON_DAY = new RegExp(
  `(?<=\\b(?:on|next|this|coming|every|each) )(?:${DAY.source})|(?:${DAY.source})(?= (?:at|morning|afternoon|evening|night|\\d))`,
  "gi",
);
const HAS_DATE =
  /\b\d{1,2}(st|nd|rd|th)\b|\b\d{1,2}\/\d{1,2}\b|\b(jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*\.? \d|\b\d{1,2} (jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)/;
const FROM_NOW = /\b(in|within) (about |around )?(half|an?|\d|[a-z]+ (hour|min))|from now\b/;
/** With one of these, a time that's named can be of something else: "tonight, about the 3 PM meeting". */
const IS_VAGUE =
  /\b(tonight|morning|afternoon|evening|lunch|dinner|breakfast|bed|later|before|after|by|until)\b/;

/**
 * The day and time the owner asked for, when it isn't what a model made of their words, and why.
 * `at` is like 2026-12-31T16:00. A small model gets a weekday or a sum wrong and is sure of it.
 */
export function rightTime(
  asked: string,
  at: string,
  now: number,
  timezone: string,
): { at: string; why: string } | undefined {
  const said = asked.toLowerCase().replace(/’/g, "'");
  const today = localParts(now, timezone);
  let date = parseIsoDate(at.slice(0, 10));
  let time = at.slice(11, 16);
  if (!date || !time) return undefined;
  const why: string[] = [];
  const isFromNow = FROM_NOW.test(said);

  const leftOut = daysLeftOut(said);
  const named = weekdaysIn((said.match(ON_DAY) ?? []).join(" ")).filter(
    (d) => !leftOut.includes(d),
  );
  const isTomorrow = /\btomorrow\b/.test(said);
  const isToday = /\b(today|tonight|this (morning|afternoon|evening))\b/.test(said);
  if (!HAS_DATE.test(said) && !isFromNow && (named.length || isTomorrow || isToday)) {
    const daysOn = Math.round((Date.parse(isoDate(date)) - Date.parse(isoDate(today))) / DAY_MS);
    // At 2 AM, "tomorrow" is often the day that has begun, and "tonight" runs past midnight.
    const isNight = today.hour < 5 || Number(time.slice(0, 2)) < 5;
    const fits =
      named.includes(weekdayOf(date)) ||
      (isTomorrow && (daysOn === 1 || (isNight && daysOn === 0))) ||
      (isToday && (daysOn === 0 || (isNight && daysOn === 1)));
    if (!fits) {
      date = named.length
        ? addDays(today, (named[0]! - weekdayOf(today) + 7) % 7 || 7)
        : addDays(today, isTomorrow ? 1 : 0);
      why.push(`they said ${named.length ? DAYS[named[0]!] : isTomorrow ? "tomorrow" : "today"}`);
    }
  }

  const times = timesIn(said);
  const spans = spansIn(said);
  if (times.length && (spans.length || !IS_VAGUE.test(said))) {
    const wanted = Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    const wrap = (minutes: number) => (minutes + 4 * HALF_DAY) % (2 * HALF_DAY);
    const counted = times.flatMap((one) => spans.map((span) => wrap(one + span)));
    const before = times.flatMap((one) => spans.map((span) => wrap(one - span)));
    const minuteNow = today.hour * 60 + today.minute;
    const fits =
      [...times, ...counted, ...before].includes(wanted) ||
      (isFromNow && spans.some((span) => Math.abs(wrap(minuteNow + span) - wanted) <= 3));
    if (!fits) {
      const [next] = (counted.length ? counted : times).toSorted(
        (a, b) => wrap(a - minuteNow) - wrap(b - minuteNow),
      );
      time = clock(next!);
      const isPast = isoDate(date) === isoDate(today) && next! <= minuteNow;
      if (isPast) date = addDays(date, 1);
      why.push(`it's ${time} by the times they gave`);
    }
  }
  return why.length ? { at: `${isoDate(date)}T${time}`, why: why.join(", and ") } : undefined;
}

/**
 * The days a repeating reminder leaves out: "every weekday except Thursday", or "but not on the
 * days I'm in court, which is Thursdays".
 */
export const daysLeftOut = (said: string): number[] =>
  weekdaysIn(/\b(except|but not|not on|other than|apart from)\b([^.!?]*)/i.exec(said)?.[2] ?? "");

/** "On Thursday at 4" is once, and "every Thursday" and "on Thursdays" aren't. */
export const isOnce = (said: string): boolean =>
  /\b(today|tonight|tomorrow|(on|next|this) (mon|tues|wednes|thurs|fri|satur|sun)day)\b/i.test(
    said,
  ) &&
  !/\b(every|each|daily|weekly|monthly|yearly|repeat\w*|(mon|tues|wednes|thurs|fri|satur|sun|week)days)\b/i.test(
    said,
  );
