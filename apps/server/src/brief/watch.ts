import { setTimeout as wait } from "node:timers/promises";
import type { AirportWeather, BriefSection, TripAirport, Watched, Watching } from "@alfred/shared";
import { generateText } from "ai";
import type { Db } from "../db/client";
import { getHome } from "../home/connection";
import { ownerPlace } from "../home/owner";
import { addDays, isoDate, localParts, parseIsoDate, parseWhen } from "../lib/zoned-time";
import { listFacts } from "../memory/store";
import { createChatModel, resolveDefaultModelId } from "../models/registry";
import { flightNow } from "../trips/flights";
import { listTrips } from "../trips/store";
import { faaDelays } from "../trips/today";
import { airportWeather, alertsFor, skyWord } from "../weather/forecast";
import { collect } from "./collect";

const HOUR_MS = 3_600_000;
/** From when a flight has a live status. */
const FLIGHT_HOURS = 48;
/** An airport's delays now say nothing about a flight further off. */
const AIRPORT_HOURS = 12;
/** A delay from which a day's plans change. */
const LONG_DELAY_MINUTES = 60;

const HOLDS_FLIGHTS = /storm|blizzard|\bice\b|snow|hurricane|typhoon|tornado|tropical|wind\b|fog/i;
const ONLY_AT_SEA = /small craft|marine|gale|surf|rip current|beach|seas\b/i;
const HARD_SKIES = ["snow", "thunderstorms", "freezing rain", "fog"];
const WORST_FIRST = { bad: 0, watch: 1, good: 2 };

const NO_KEY = "The airline's own delays need a FlightAware key, in Settings, Connections";
const NO_AIRPORT = "Alfred doesn't know both airports yet. Its page asks which ones";

type Reason = { text: string; isBad?: boolean };

/** What the weather at one end of a flight could do to it. */
function weatherReasons(weather: AirportWeather, place: string, verb: "leave" | "land"): Reason[] {
  const { hazards, alerts, code } = weather;
  const sky = code === undefined ? "" : skyWord(code);
  // The airport's own forecast ends a day ahead. Until then the general one has to do.
  const skies = hazards.length || !HARD_SKIES.includes(sky) ? hazards : [`${sky} forecast`];
  const all = new Intl.ListFormat("en-US").format(skies).toLowerCase();
  return [
    ...alerts
      .filter(({ event }) => HOLDS_FLIGHTS.test(event) && !ONLY_AT_SEA.test(event))
      .map(({ event, until }) => ({
        text: `${event} in ${place}${until ? ` until ${until}` : ""}`,
        isBad: /warning/i.test(event),
      })),
    ...(all
      ? [{ text: `${all[0]!.toUpperCase()}${all.slice(1)} in ${place} when you ${verb}` }]
      : []),
  ];
}

/** The flights of the next two days, until they've landed, and what could go wrong with each. */
async function watchFlights(db: Db, timezone: string): Promise<Watched[]> {
  const now = Date.now();
  const today = isoDate(localParts(now, timezone));
  const tomorrow = isoDate(addDays(parseIsoDate(today)!, 1));
  const booked = (await listTrips(db)).flatMap((trip) =>
    trip.bookings.flatMap((booking) => {
      if (booking.kind !== "flight") return [];
      const about = parseWhen(booking.start, timezone).ms;
      const isSoon = about < now + FLIGHT_HOURS * HOUR_MS && about > now - 24 * HOUR_MS;
      return isSoon ? [{ trip, booking }] : [];
    }),
  );
  const flights = booked.map(async ({ trip, booking }): Promise<Watched[]> => {
    const flight = await flightNow(db, booking);
    const { status, origin, destination } = flight;
    const clock = (iso: string, airport?: TripAirport) =>
      new Date(iso).toLocaleTimeString("en-US", {
        timeZone: airport?.timezone ?? timezone,
        hour: "numeric",
        minute: "2-digit",
      });
    const leavesAt =
      status?.leaves ??
      flight.leavesAt ??
      new Date(parseWhen(booking.start, timezone).ms).toISOString();
    const leaves = Date.parse(leavesAt);
    const day = isoDate(localParts(leaves, origin?.timezone ?? timezone));
    const weekday = new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
      timeZone: "UTC",
      weekday: "long",
    });
    const name = day === today ? "Today" : day === tomorrow ? "Tomorrow" : weekday;
    const result = {
      id: booking.id,
      topic: "Flight",
      title: `${flight.number ?? booking.title}${destination ? ` to ${destination.city}` : ""}`,
      when: booking.start.includes("T") ? `${name} at ${clock(leavesAt, origin)}` : name,
      url: `/trips/${trip.id}/today?day=${booking.start.slice(0, 10)}`,
    };
    const state = status?.state;
    if (state === "landed") return [];
    if (state === "cancelled") {
      const says = "Cancelled. Ask the airline for another flight or your money back.";
      return [{ ...result, level: "bad", says, reasons: [] }];
    }
    if (state === "taxiing" || state === "flying") {
      const lands = status?.arrives ? ` It lands at ${clock(status.arrives, destination)}.` : "";
      return [{ ...result, level: "good", says: `It has left.${lands}`, reasons: [] }];
    }
    // Without a status there's no telling whether it has left.
    if (!status && leaves < now) return [];

    const reasons: Reason[] = [];
    const looked: string[] = [];
    if (status) {
      const late = Math.round((leaves - Date.parse(status.scheduledOut ?? leavesAt)) / 60_000);
      if (state === "diverted")
        reasons.push({ text: "It's going to another airport", isBad: true });
      else if (state === "delayed") {
        reasons.push({ text: `${late} minutes late so far`, isBad: late >= LONG_DELAY_MINUTES });
      }
    }
    const lands = status?.arrives
      ? Date.parse(status.arrives)
      : booking.end?.includes("T")
        ? parseWhen(booking.end, destination?.timezone ?? timezone).ms
        : leaves + 3 * HOUR_MS;
    const ends = [
      { airport: origin, at: leaves, verb: "leave" as const, elsewhere: /^(Arrivals|.* to here) / },
      { airport: destination, at: lands, verb: "land" as const, elsewhere: /^Departures are / },
    ];
    for (const { airport, at, verb, elsewhere } of ends) {
      if (!airport) continue;
      const weather = await airportWeather(airport, at);
      if (weather.code !== undefined || weather.hazards.length) looked.push(airport.code);
      reasons.push(...weatherReasons(weather, airport.city, verb));
      if (airport.country !== "US" || leaves > now + AIRPORT_HOURS * HOUR_MS) continue;
      const delays = await faaDelays(airport.code).catch(() => []);
      for (const delay of delays.filter((text) => !elsewhere.test(text))) {
        const text = delay.replace("to here", `to ${airport.code}`);
        const isNamed = text !== delay;
        reasons.push({
          text: isNamed ? text : `${airport.code}: ${text}`,
          isBad: /stopped|airport is closed/.test(text),
        });
      }
    }
    reasons.sort((a, b) => Number(b.isBad ?? false) - Number(a.isBad ?? false));
    const notes = [
      ...(status ? [] : [flight.statusNote ?? NO_KEY]),
      ...(origin && destination ? [] : [NO_AIRPORT]),
    ];
    const level = reasons.some(({ isBad }) => isBad) ? "bad" : reasons.length ? "watch" : "good";
    const says = {
      bad: "It may well not leave as planned. Ask the airline what changing it would cost.",
      watch: "It could be late. Look again before you leave.",
      good:
        status || looked.length
          ? `${status ? "On time" : "Nothing in its way so far"}${looked.length ? `, and no bad weather at ${looked.join(" or ")}` : ""}.`
          : "Its status and the weather can't be looked at just now.",
    }[level];
    return [{ ...result, level, says, reasons: [...reasons.map(({ text }) => text), ...notes] }];
  });
  return (await Promise.all(flights)).flat();
}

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

/** Several looks in a row, while the model chooses, share one read of the day. */
const DAY_KEPT_MS = 45_000;
/** Nobody waits longer than this for a slow service. The rest comes with the next look. */
const PATIENCE_MS = 4_000;
const MOST = 2;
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

type Day = { readAt: number; sections: Promise<BriefSection[]> };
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
    ({ topic, title, when = "", says = "" }, i) => `${i + 1}. ${topic}: ${title} ${when}. ${says}`,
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
 * The one or two things that matter most to the owner right now. A flight today and a weather
 * warning always come first, and the model chooses among the rest of their day.
 */
export async function watching(db: Db, timezone: string): Promise<Watching> {
  const now = Date.now();
  let day = days.get(db);
  if (!day || now - day.readAt > DAY_KEPT_MS) {
    day = { readAt: now, sections: collect(db, timezone).then(({ sections }) => sections) };
    days.set(db, day);
  }
  const orNone = (error: unknown): Watched[] => {
    console.error("[alfred] couldn't look at flights or the weather:", error);
    return [];
  };
  const [flights, warnings, sections] = await Promise.all([
    watchFlights(db, timezone).catch(orNone),
    watchWeather(db).catch(orNone),
    Promise.race([day.sections, wait(PATIENCE_MS).then(() => undefined)]),
  ]);

  const lines = (sections ?? []).flatMap(({ title: topic, lines }) =>
    lines.flatMap(({ text, url, isUrgent, at, booking }): (Watched & { rank: number })[] => {
      const isShown =
        flights.some(({ id, title }) => id === booking || mentions(text, title)) ||
        warnings.some(({ title }) => text.startsWith(title));
      const minutes = at ? Math.round((Date.parse(at) - now) / 60_000) : undefined;
      if (isShown || (minutes !== undefined && minutes < -15)) return [];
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
          rank: isUrgent ? -2 : isNear ? -1 : topicRank < 0 ? TOPICS.length : topicRank,
        },
      ];
    }),
  );
  const isFirst = ({ topic, level, when = "" }: Watched) =>
    level === "bad" || (topic === "Flight" && when.startsWith("Today"));
  const watched = [...flights, ...warnings].sort(
    (a, b) => WORST_FIRST[a.level] - WORST_FIRST[b.level],
  );
  const first = watched.filter(isFirst);
  const rest = [
    ...watched.filter((item) => !isFirst(item)),
    ...lines.sort((a, b) => a.rank - b.rank).map(({ rank, ...item }) => item),
  ];

  // The model takes a few seconds, so it chooses while the last choice, or the plain order, shows.
  const from = `${new Date(now).getHours()} ${rest.map(({ id }) => id).join("\n")}`;
  let choice = choices.get(db) ?? { from: "", ids: [], isChoosing: false };
  if (sections && rest.length > 1 && choice.from !== from) {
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
  const best = rest
    .toSorted((a, b) => place(a) - place(b))
    .slice(0, Math.max(0, MOST - first.length));
  return {
    checkedAt: new Date().toISOString(),
    watched: [...first, ...best],
    more: rest.length - best.length,
    isChoosing: !sections || choice.isChoosing,
  };
}

/** Whether a line of the day is about this flight, as airlines put theirs in the calendar too. */
const mentions = (text: string, flight: string) => {
  const [, airline, number] = /^(\w{2}) (\d+) /.exec(`${flight} `) ?? [];
  return Boolean(airline) && new RegExp(`\\b${airline}\\s?${number}\\b`).test(text);
};
