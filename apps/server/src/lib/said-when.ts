import { addDays, DAY_MS, isoDate, localParts, parseIsoDate, weekdayOf } from "./zoned-time";

// A small model gets "Thursday" and "four hours after quarter past one" wrong, and is sure of it.
// What's here only doubts a time it worked out, and never changes one: people say these things in
// more ways than any rule knows, and a right time made wrong is worse than a question too many.

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY =
  /\b(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|saturday|sunday)s?\b/gi;
const HOUR = 60;
const HALF_DAY = 12 * HOUR;
const wrap = (minutes: number) => (minutes + 4 * HALF_DAY) % (2 * HALF_DAY);

const ONES =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
const TENS = ["twenty", "thirty", "forty", "fifty"];
/** "Six forty-five" as "6 45", in small letters. */
const inDigits = (said: string) =>
  said
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(
      RegExp(`\\b(${TENS.join("|")})(?:[ -](${ONES.slice(1, 10).join("|")}))?\\b`, "g"),
      (_, ten: string, one?: string) =>
        `${TENS.indexOf(ten) * 10 + 20 + ONES.indexOf(one ?? "zero")}`,
    )
    .replace(RegExp(`\\b(${ONES.join("|")})\\b`, "g"), (word) => `${ONES.indexOf(word)}`)
    .replace(/\ba couple( of)?\b/g, "2");

/** The days of the week that are named, 0 for Sunday. */
const weekdaysIn = (text: string): number[] =>
  [...text.matchAll(DAY)].map(([word]) =>
    DAYS.findIndex((day) => day.toLowerCase().startsWith(word.toLowerCase().slice(0, 3))),
  );

/** Every time of day the numbers in it could mean, in minutes after midnight. */
function timesIn(said: string): number[] {
  const times: number[] = [];
  const add = (hour: number, minute: number) => {
    if (hour <= 24 && minute < 60) times.push(wrap(hour * HOUR + minute));
    if (hour <= 12 && minute < 60) times.push(wrap(hour * HOUR + minute + HALF_DAY));
  };
  for (const [, h, m] of said.matchAll(/\b(\d{1,2})(?:[:.]| )?(\d\d)\b/g))
    add(Number(h), Number(m));
  for (const [, h] of said.matchAll(/(?<![\d:.$])\b(\d{1,2})(?=\D|$)(?![:.]\d)/g))
    add(Number(h), 0);
  for (const [, part, way, h] of said.matchAll(
    /\b(half|quarter|\d{1,2})(?: minutes?| mins?)?(?: (past|after|to|till?|of|before))? (\d{1,2})\b/g,
  )) {
    const minutes = part === "half" ? 30 : part === "quarter" ? 15 : Number(part);
    if (!way && part !== "half") continue;
    const isBefore = way && !/past|after/.test(way);
    const at = Number(h) * HOUR + (isBefore ? -minutes : minutes);
    times.push(wrap(at), wrap(at + HALF_DAY));
  }
  if (/\bnoon\b/.test(said)) times.push(HALF_DAY);
  if (/\bmidnight\b/.test(said)) times.push(0);
  return times;
}

/** "4 hours", "an hour and a half" and "an hour and 45 minutes", in minutes. */
function spansIn(said: string): number[] {
  const spans: number[] = [];
  const part = (word = "") => (word === "half" ? 30 : word === "quarter" ? 15 : 0);
  for (const [, count, more, after, minutes] of said.matchAll(
    /\b(\d+(?:\.\d+)?|an?)(?: and a (half|quarter))?(?: |-)(?:hours?|hrs?)\b(?: and (?:a (half|quarter)|(\d+)))?/g,
  )) {
    const hours = /^an?$/.test(count!) ? 1 : Number(count);
    spans.push(Math.round(hours * HOUR + part(more) + part(after) + Number(minutes ?? 0)));
  }
  for (const [, count] of said.matchAll(/\b(\d+)(?: |-)(?:minutes?|mins?)\b/g)) {
    spans.push(Number(count));
  }
  if (/\bthree quarters|3 quarters\b/.test(said)) spans.push(45);
  if (/\bhalf (an )?hour\b/.test(said)) spans.push(30);
  if (/\bquarter (of an )?hour\b/.test(said)) spans.push(15);
  return spans;
}

/** With one of these, the day or the time is counted from something else, or left to him. */
const DAY_IS_COUNTED =
  /\b(before|after|weeks?|months?|days?|eve|first|last|\d+(st|nd|rd|th)|(jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*\.? \d+)\b|\d\/\d/;
const TIME_IS_LEFT =
  /\b(tonight|this (morning|afternoon|evening)|in the (morning|afternoon|evening)|lunch\w*|dinner|supper|breakfast|bed\w*|later|soon|by|until|days?|weeks?|months?|ish)\b|\dish\b/;
const HAS_TIME =
  /\d[:.]\d\d|\d ?[ap]\.?m\b|\d o'?clock|\bat (a )?(\d|half|quarter)|\b(half|quarter|\d+) (past|after|to|till?) \d|\b(noon|midnight)\b/;
const REPEATS =
  /\b(every|each|daily|nightly|weekly|monthly|yearly|annually|once a|twice|times|always|repeat\w*|regularly|from now on|(mon|tues|wednes|thurs|fri|satur|sun|week)days|\w+ (mornings|evenings|nights|afternoons)|weekends?)\b/i;

/**
 * Why the day and time a model worked out, such as 2026-12-31T16:00, don't fit what the owner
 * said, or nothing when they do or it can't be told.
 */
export function doubtAbout(
  asked: string,
  at: string,
  repeats: boolean,
  now: number,
  timezone: string,
): string | undefined {
  const said = inDigits(asked);
  const today = localParts(now, timezone);
  const date = parseIsoDate(at.slice(0, 10));
  if (!date) return undefined;

  const named = weekdaysIn(asked);
  // "On Monday, Wednesday and Friday" is every week too.
  const comesRound = REPEATS.test(asked) || new Set(named).size > 2;
  const isTomorrow = /\btomorrow\b/.test(said);
  // "Yes", to "Every Thursday?", says nothing of that either.
  const saysWhen = named.length > 0 || isTomorrow || HAS_TIME.test(said);
  if (repeats && !comesRound && saysWhen) return "Nothing was said about it coming round again.";

  if (!comesRound && (named.length || isTomorrow) && !DAY_IS_COUNTED.test(said)) {
    const daysOn = Math.round((Date.parse(isoDate(date)) - Date.parse(isoDate(today))) / DAY_MS);
    // "At 6, that Friday's meeting has moved" is for today, and "remind me Friday" isn't.
    const isToday =
      daysOn === 0 &&
      !/remind me (on |this |next )?(mon|tue|wed|thu|fri|sat|sun|tomorrow)|(day|tomorrow) at \d/.test(
        said,
      );
    // At 2 AM, "tomorrow" is often the day that has begun, and "tonight" runs past midnight.
    const isNight = today.hour < 5 && daysOn === 0;
    const isTonight = /\b(today|tonight)\b/.test(said) && daysOn <= 1;
    const fits = named.includes(weekdayOf(date)) || (isTomorrow && daysOn === 1);
    if (!fits && !isToday && !isNight && !isTonight) {
      const words = [...named.map((day) => DAYS[day]), isTomorrow && "tomorrow"].filter(Boolean);
      const [day] = named;
      const next = addDays(today, day === undefined ? 1 : (day - weekdayOf(today) + 7) % 7 || 7);
      return `${words.join(" and ")} was asked for, and ${isoDate(date)} is a ${DAYS[weekdayOf(date)]}. The next ${day === undefined ? "day" : DAYS[day]} is ${isoDate(next)}.`;
    }
  }

  const spans = spansIn(said);
  const isFromNow =
    /\b(in|within) (about |around |another )?(\d|an? |half|a quarter)|from now\b/.test(said);
  if (at.length < 16 || TIME_IS_LEFT.test(said)) return undefined;
  if (!HAS_TIME.test(said) && !(isFromNow && spans.length)) return undefined;
  // "The dentist is at 3, so tell me before" leaves how long before to him.
  if (/\b(before|after)\b/.test(said) && !spans.length) return undefined;
  const wanted = Number(at.slice(11, 13)) * HOUR + Number(at.slice(14, 16));
  const times = timesIn(said);
  const both = [...spans, ...spans.flatMap((a) => spans.flatMap((b) => [a + b, a - b]))];
  const minuteNow = today.hour * HOUR + today.minute;
  const fits =
    times.includes(wanted) ||
    times.some((time) =>
      both.some((b) => wrap(time + b) === wanted || wrap(time - b) === wanted),
    ) ||
    (isFromNow && both.some((b) => Math.abs(wrap(minuteNow + b) - wanted) <= 5));
  if (fits) return undefined;
  return `${at.slice(11, 16)} is none of the times that were said, nor one counted from them.`;
}

const LIST = `(?:(?:,? (?:and |or )?|,)?(?:on )?(?:the )?(?:${DAY.source}|weekends?))+`;
const LEFT_OUT = new RegExp(
  `\\b(?:except|besides|skip(?:ping)?|excluding|without|not|other than|apart from|but)(?: not)?(?: for)?(${LIST})|\\bexcept\\b[^.!?]*\\bwhich (?:is|are)(${LIST})`,
  "i",
);

/** The days a repeating reminder leaves out: "every weekday except Thursday", "every day but Sunday". */
export function daysLeftOut(said: string): number[] {
  const found = LEFT_OUT.exec(said)?.[0] ?? "";
  const days = [...weekdaysIn(found), ...(/\bweekends?\b/i.test(found) ? [0, 6] : [])];
  return [...new Set(days)];
}
