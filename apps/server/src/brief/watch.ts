import { setTimeout as wait } from "node:timers/promises";
import type { BriefSection, Watched, Watching } from "@alfred/shared";
import { generateText } from "ai";
import { all, type Db } from "../db/client";
import { getHome } from "../home/connection";
import { ownerPlace } from "../home/owner";
import { listFacts } from "../memory/store";
import { createChatModel, resolveDefaultModelId } from "../models/registry";
import { listTrips } from "../trips/store";
import { alertsFor } from "../weather/forecast";
import { collect } from "./collect";
import { ONLY_AT_SEA, watchFlights } from "./flights";

const WORST_FIRST = { bad: 0, watch: 1, good: 2 };

/** Weather warnings where the owner is. */
async function watchWeather(db: Db): Promise<Watched[]> {
  if (!(await getHome(db))) return [];
  const place = await ownerPlace(db);
  if ("problem" in place) return [];
  return ((await alertsFor(place)) ?? [])
    .filter(({ event }) => !ONLY_AT_SEA.test(event))
    .map(({ event, until, advice }) => ({
      id: `${event} ${until}`,
      topic: "Weather warning",
      level: /warning|emergency/i.test(event) ? ("bad" as const) : ("watch" as const),
      title: event,
      when: until && `until ${until}`,
      says: advice ?? "The weather service gives no advice with it.",
      reasons: [],
    }));
}

/** Chats of the last days in which Alfred waits for a yes or no, such as to send an email. */
async function waitingChats(db: Db): Promise<Watched[]> {
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const rows = await all<{ id: string; title: string | null }>(
    db,
    `SELECT t.id, t.title FROM threads t JOIN messages m ON m.thread_id = t.id
     WHERE t.id NOT LIKE 'voice-%' AND t.updated_at > ? AND m.content LIKE '%"approval-requested"%'
       AND m.created_at = (SELECT MAX(created_at) FROM messages WHERE thread_id = t.id)
     ORDER BY t.updated_at DESC LIMIT 1`,
    [since],
  );
  return rows.map(({ id, title }) => ({
    id: `chat ${id}`,
    topic: "Waiting for your OK",
    level: "watch",
    title: title ?? "A chat",
    says: "Nothing has been done yet. Alfred waits for your yes or no in this chat.",
    reasons: [],
    url: `/chat/${encodeURIComponent(id)}`,
  }));
}

/** Several looks in a row, while the model chooses, share one read of the day. */
const DAY_KEPT_MS = 45_000;
/** Nobody waits longer than this for a slow service. The rest comes with the next look. */
const PATIENCE_MS = 4_000;
const MOST = 2;
/** With a flight and a warning or two, none of them gives way. */
const MOST_FIRST = 3;
/** For when no model can choose, after what's urgent and what starts within three hours. */
const TOPICS = [
  "Calendar",
  "Travel",
  "Bills",
  "On your cards",
  "Last days to return",
  "Packages",
  "To do",
  "Waiting for your answer",
  "Birthdays",
  "Tax forms",
];

type Day = { readAt: number; read: Promise<{ sections: BriefSection[]; problems: string[] }> };
const days = new WeakMap<Db, Day>();
type Choice = { from: string; ids: string[]; isChoosing: boolean };
const choices = new WeakMap<Db, Choice>();

const SYSTEM = `You're the butler of the owner of this list, which is what's going on in their life today.
Choose the one or two things that matter most to them right now: what they'd be sorry to miss, be late for or lose money by.
Health, family, travel, money going wrong and anything with a time that's near come before routine. Everyday meetings, small amounts, and what can wait until tomorrow only count when there's nothing else.
Answer with their numbers only, the most important first, such as: 3, 1`;

/** Has the model choose what matters most, by what it knows about the owner. */
async function choose(db: Db, items: Watched[], timezone: string): Promise<string[]> {
  const modelId = await resolveDefaultModelId();
  if (!modelId) return [];
  const facts = (await listFacts(db)).slice(-40).map(({ fact }) => `- ${fact}`);
  const now = new Date().toLocaleString("en-US", {
    timeZone: timezone,
    weekday: "long",
    hour: "numeric",
    minute: "2-digit",
  });
  const list = items.map(
    ({ topic, title, when = "", says = "", reasons }, i) =>
      `${i + 1}. ${topic}: ${[`${title} ${when}`.trim(), says, ...reasons].filter(Boolean).join(". ")}`,
  );
  const { text } = await generateText({
    model: createChatModel(modelId),
    system: SYSTEM,
    prompt: `It's ${now}.\n\nWhat you know about them:\n${facts.join("\n") || "- Nothing yet"}\n\nThe list:\n${list.join("\n")}`,
    maxOutputTokens: 50,
    providerOptions: { ollama: { think: false } },
    abortSignal: AbortSignal.timeout(60_000),
  });
  return (text.match(/\d+/g) ?? []).flatMap((number) => items[Number(number) - 1]?.id ?? []);
}

/**
 * The one or two things that matter most to the owner right now. A flight in the next day, a weather
 * warning and what waits for their OK always come first, and the model chooses among the rest.
 */
export async function watching(db: Db, timezone: string): Promise<Watching> {
  const now = Date.now();
  let day = days.get(db);
  if (!day || now - day.readAt > DAY_KEPT_MS) {
    day = { readAt: now, read: collect(db, timezone) };
    days.set(db, day);
  }
  const problems: string[] = [];
  let isWaiting = false;
  /** What a service answers, or nothing yet when it's slow, or nothing with a word about it. */
  const look = async <T>(name: string, answer: Promise<T>, nothing: T): Promise<T> => {
    const late = wait(PATIENCE_MS).then(() => {
      isWaiting = true;
      return nothing;
    });
    try {
      return await Promise.race([answer, late]);
    } catch (error) {
      console.error(`[alfred] couldn't look at ${name}:`, error);
      problems.push(name);
      return nothing;
    }
  };
  const [flights, warnings, chats, trips, read] = await Promise.all([
    look("Flights", watchFlights(db, timezone), []),
    look("Weather warnings", watchWeather(db), []),
    waitingChats(db),
    listTrips(db),
    look("Your day", day.read, undefined),
  ]);
  // "Calendar couldn't be looked at. Google is busy right now."
  problems.push(...(read?.problems ?? []).map((problem) => problem.split(" couldn't ")[0]!));

  // Flights have a place of their own, also once they've landed.
  const booked = trips.flatMap(({ bookings }) => bookings.filter(({ kind }) => kind === "flight"));
  const isFlight = (text: string, booking?: string) =>
    booked.some(({ id }) => id === booking) ||
    flights.some(({ item }) => mentions(text, item.title));
  const lines = (read?.sections ?? []).flatMap(({ title: topic, lines }) =>
    lines.flatMap(({ text, url, isUrgent, at, booking }): (Watched & { rank: number })[] => {
      const minutes = at ? Math.round((Date.parse(at) - now) / 60_000) : undefined;
      if (minutes !== undefined && minutes < -15) return [];
      if (isFlight(text, booking) || (topic === "Weather" && isUrgent)) return [];
      const isNear = minutes !== undefined && minutes < 180;
      const topicRank = TOPICS.indexOf(topic);
      // "4:00 PM: Dentist" and "Lakeshore Power: $98.10 due tomorrow" are a title and more.
      const [, time, timed] = /^(All day|\d+:\d\d [AP]M): (.+)$/.exec(text) ?? [];
      const [title = text, ...more] = timed ? [timed] : text.split(": ");
      const left = minutes === undefined || minutes > 90 ? undefined : Math.max(0, minutes);
      const soon = left && `in ${left} minute${left === 1 ? "" : "s"}`;
      return [
        {
          // An account's worth moves all day, and the model isn't asked again for that.
          id: `${topic} ${topic === "Portfolio" ? title : text}`,
          topic,
          level: isUrgent ? "bad" : minutes !== undefined && minutes <= 60 ? "watch" : "good",
          title,
          when: [time?.replace("All", "all"), left === 0 ? "now" : soon].filter(Boolean).join(", "),
          says: more.join(": ") || undefined,
          reasons: [],
          url,
          // What's overdue can wait a little longer, and a dentist can't.
          rank: isNear ? -2 : isUrgent ? -1 : topicRank < 0 ? TOPICS.length : topicRank,
        },
      ];
    }),
  );
  const isWarning = ({ level }: Watched) => level === "bad";
  const first = [
    ...[
      ...flights.filter(({ item, isSoon }) => isSoon || isWarning(item)).map(({ item }) => item),
      ...warnings.filter(isWarning),
    ].sort((a, b) => WORST_FIRST[a.level] - WORST_FIRST[b.level]),
    ...chats,
  ];
  const rest = [
    ...flights.filter(({ item, isSoon }) => !isSoon && !isWarning(item)).map(({ item }) => item),
    ...warnings.filter((item) => !isWarning(item)),
    ...lines.sort((a, b) => a.rank - b.rank).map(({ rank, ...item }) => item),
  ];

  // The model takes a few seconds, so it chooses while the last choice, or the plain order, shows.
  const from = `${new Date(now).getHours()} ${rest.map(({ id }) => id).join("\n")}`;
  let choice = choices.get(db) ?? { from: "", ids: [], isChoosing: false };
  if (read && rest.length > 1 && choice.from !== from) {
    const next: Choice = { from, ids: choice.ids, isChoosing: true };
    choice = next;
    choices.set(db, next);
    void choose(db, rest, timezone)
      .then((ids) => Object.assign(next, { ids }))
      .catch((error) => console.error("[alfred] couldn't choose what matters today:", error))
      .finally(() => Object.assign(next, { isChoosing: false }));
  }
  const place = ({ id }: Watched) => {
    const at = choice.ids.indexOf(id);
    return at < 0 ? choice.ids.length : at;
  };
  const best = rest.toSorted((a, b) => place(a) - place(b));
  const watched = [
    ...first.slice(0, MOST_FIRST),
    ...best.slice(0, Math.max(0, MOST - first.length)),
  ];
  return {
    checkedAt: new Date().toISOString(),
    watched,
    more: first.length + rest.length - watched.length,
    problems,
    isChoosing: isWaiting || choice.isChoosing,
  };
}

/** Whether a line of the day is about this flight, as airlines put theirs in the calendar too. */
const mentions = (text: string, flight: string) => {
  const [, airline, number] = /^(\w{2}) (\d+) /.exec(`${flight} `) ?? [];
  return Boolean(airline) && new RegExp(`\\b${airline}\\s?${number}\\b`).test(text);
};
