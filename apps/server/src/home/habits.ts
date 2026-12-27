import type { HabitsState, HomeHabit } from "@alfred/shared";
import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { Db } from "../db/client";
import { DAY_MS, isoDate, localParts, parseIsoDate, weekdayOf } from "../lib/zoned-time";
import { sendPush } from "../push/push";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { callHome, getHome, HomeError } from "./connection";

type SavedHabits = {
  enabled: boolean;
  timezone: string;
  checkedAt: string | null;
  error: string | null;
  found: HomeHabit[];
  told: string[];
  dismissed: string[];
  /** Each habit that was automated, with Home Assistant's id for the automation. */
  automated: { habit: HomeHabit; automationId: string }[];
};
const NOTHING: SavedHabits = {
  enabled: false,
  timezone: "UTC",
  checkedAt: null,
  error: null,
  found: [],
  told: [],
  dismissed: [],
  automated: [],
};

const CHECK_EVERY_MS = 12 * 60 * 60_000;
const NOTIFY_HOUR = 9;
const LOOK_BACK_DAYS = 14;
const MOST_AT_ONCE = 100;
/** With less than a week to go by, anything looks like a habit. */
const LEAST_DAYS = 7;
const LEAST_TIMES = 5;
const MOST_DAYS_SHARE = 0.7;
/** How far apart in a day the same thing can be and still be the same habit. */
const WINDOW_MINUTES = 40;
/** The owner's day ends at 4 in the morning, so 11:50 PM and 12:10 AM are the same evening. */
const DAY_STARTS_MINUTES = 4 * 60;

/** What can be automated, by what a thing changed to. Opening up and unlocking are left out. */
const ACTIONS: Record<string, { service: string; words: string }> = {
  "light on": { service: "light.turn_on", words: "turn on" },
  "light off": { service: "light.turn_off", words: "turn off" },
  "switch on": { service: "switch.turn_on", words: "turn on" },
  "switch off": { service: "switch.turn_off", words: "turn off" },
  "fan on": { service: "fan.turn_on", words: "turn on" },
  "fan off": { service: "fan.turn_off", words: "turn off" },
  "cover closed": { service: "cover.close_cover", words: "close" },
  "lock locked": { service: "lock.lock", words: "lock" },
};

type LogEntry = {
  when: string | number;
  state?: string;
  entity_id?: string;
  context_event_type?: string;
  context_domain?: string;
  context_entity_id?: string;
};

const clock = (minutes: number) => {
  const at = Math.round(minutes / 5) * 5;
  const hour = Math.floor(at / 60) % 24;
  const minute = at % 60;
  return {
    time: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    words: `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`,
  };
};

/** What's done at about the same time on most days, in what Home Assistant logged. */
export function habitsIn(
  log: LogEntry[],
  names: Map<string, string>,
  timezone: string,
  now = Date.now(),
): HomeHabit[] {
  /** Each thing that was done, with the days it was and at which minute of the day. */
  const done = new Map<string, { day: string; minute: number }[]>();
  let oldest = now;
  for (const entry of log) {
    const ms = typeof entry.when === "number" ? entry.when * 1000 : Date.parse(entry.when);
    if (Number.isNaN(ms)) continue;
    oldest = Math.min(oldest, ms);
    const { entity_id: id = "", state = "" } = entry;
    // What an automation or a script did is no habit of the owner's.
    const by = `${entry.context_event_type} ${entry.context_domain} ${entry.context_entity_id}`;
    if (/\b(automation|script)/.test(by) || !ACTIONS[`${id.split(".")[0]} ${state}`]) continue;
    const at = localParts(ms - DAY_STARTS_MINUTES * 60_000, timezone);
    const key = `${id} ${state}`;
    const times = done.get(key) ?? [];
    times.push({ day: isoDate(at), minute: at.hour * 60 + at.minute });
    done.set(key, times);
  }

  const days = Math.min(LOOK_BACK_DAYS, Math.floor((now - oldest) / DAY_MS));
  if (days < LEAST_DAYS) return [];
  const isWeekday = (day: string) => ![0, 6].includes(weekdayOf(parseIsoDate(day)!));
  const lastDays = Array.from({ length: days }, (_, i) =>
    isoDate(localParts(now - i * DAY_MS - DAY_STARTS_MINUTES * 60_000, timezone)),
  );
  const weekdays = lastDays.filter(isWeekday).length;

  type Found = { id: string; state: string; minute: number; times: number; onlyWeekdays: boolean };
  const found: Found[] = [];
  for (const [key, times] of done) {
    // The stretch of the day in which it was done on the most days.
    let best: { day: string; minute: number }[] = [];
    for (const { minute: from } of times) {
      const inside = times.filter((t) => t.minute >= from && t.minute < from + WINDOW_MINUTES);
      const once = [...new Map(inside.map((t) => [t.day, t])).values()];
      if (once.length > best.length) best = once;
    }
    const onWeekdays = best.filter(({ day }) => isWeekday(day)).length;
    const onWeekends = best.length - onWeekdays;
    // First, as five days of seven are most days too.
    const onlyWeekdays = onWeekdays / weekdays >= 0.8 && onWeekends <= 1;
    const isDaily = !onlyWeekdays && best.length / days >= MOST_DAYS_SHARE;
    if (best.length < LEAST_TIMES || (!isDaily && !onlyWeekdays)) continue;
    const sorted = best.map(({ minute }) => minute).sort((a, b) => a - b);
    const [id = "", state = ""] = key.split(" ");
    const minute = (sorted[Math.floor(sorted.length / 2)]! + DAY_STARTS_MINUTES) % (24 * 60);
    found.push({ id, state, minute, times: best.length, onlyWeekdays });
  }

  // Things done together, such as all the lights at bedtime, are one habit.
  const groups: Found[][] = [];
  for (const item of found.sort((a, b) => a.minute - b.minute)) {
    const action = ACTIONS[`${item.id.split(".")[0]} ${item.state}`]!.service;
    const same = groups.find(
      ([first]) =>
        ACTIONS[`${first!.id.split(".")[0]} ${first!.state}`]!.service === action &&
        first!.onlyWeekdays === item.onlyWeekdays &&
        item.minute - first!.minute <= 10,
    );
    if (same) same.push(item);
    else groups.push([item]);
  }
  return groups.map((group) => {
    const [first] = group as [Found];
    const { service, words } = ACTIONS[`${first.id.split(".")[0]} ${first.state}`]!;
    const entities = group.map(({ id }) => id).sort();
    const called = entities.map((id) => names.get(id) ?? id);
    const things = `the ${called.length > 1 ? `${called.slice(0, -1).join(", ")} and ${called.at(-1)}` : called[0]}`;
    const at = clock(first.minute);
    const often = first.onlyWeekdays ? "on weekdays" : "most days";
    return {
      id: `${service} ${entities.join(",")}`,
      says: `You ${words} ${things} around ${at.words} ${often}: ${Math.min(...group.map((g) => g.times))} times in the last ${days} days.`,
      name: `${words[0]!.toUpperCase()}${words.slice(1)} ${things} at ${at.words}`,
      entities,
      service,
      time: at.time,
      onlyWeekdays: first.onlyWeekdays,
    };
  });
}

/** Looks for habits, and offers each new one once. */
export async function checkHabits(db: Db): Promise<void> {
  const saved = await getSetting<SavedHabits>(db, SETTING.habits);
  if (!saved?.enabled) return;
  let { found, told } = saved;
  let error: string | null = null;
  try {
    const home = await getHome(db);
    if (!home) throw new HomeError("Home Assistant isn't connected.");
    const states = (await (await callHome(home, "/api/states")).json()) as {
      entity_id: string;
      attributes: { friendly_name?: string; device_class?: string; entity_id?: string[] };
    }[];
    const domains = new Set(Object.keys(ACTIONS).map((key) => key.split(" ")[0]));
    const names = new Map(
      states
        .filter(
          ({ entity_id, attributes }) =>
            domains.has(entity_id.split(".")[0]) &&
            // A group does what its members do, and a garage door shouldn't move by itself.
            !attributes.entity_id &&
            !["garage", "gate"].includes(attributes.device_class ?? ""),
        )
        .map(({ entity_id, attributes }) => [entity_id, attributes.friendly_name ?? entity_id]),
    );
    const from = new Date(Date.now() - LOOK_BACK_DAYS * DAY_MS).toISOString();
    const ids = [...names.keys()];
    const log: LogEntry[] = [];
    // They go in the address, which can't be too long.
    for (let start = 0; start < ids.length; start += MOST_AT_ONCE) {
      const query = new URLSearchParams({
        end_time: new Date().toISOString(),
        entity: ids.slice(start, start + MOST_AT_ONCE).join(","),
      });
      const response = await callHome(home, `/api/logbook/${from}?${query}`);
      log.push(...((await response.json()) as LogEntry[]));
    }
    found = habitsIn(log, names, saved.timezone);
  } catch (problem) {
    error = (problem as Error).message;
  }
  const latest = (await getSetting<SavedHabits>(db, SETTING.habits)) ?? saved;
  const news = offered({ ...latest, found }).filter(({ id }) => !told.includes(id));
  const isMorning = localParts(Date.now(), saved.timezone).hour >= NOTIFY_HOUR;
  if (news.length && isMorning && latest.enabled) {
    const { sent } = await sendPush(db, {
      title: "Shall I do this for you?",
      body:
        news.length === 1
          ? news[0]!.says
          : `I noticed ${news.length} things you do at home most days that I could do.`,
      url: "/settings/habits",
      tag: "habits",
    });
    if (sent) told = [...told, ...news.map(({ id }) => id)];
  }
  await setSetting(db, SETTING.habits, {
    ...latest,
    found,
    told,
    error,
    checkedAt: new Date().toISOString(),
  });
}

/** Less what the owner said no to, or already has an automation for. */
const offered = ({ found, dismissed, automated }: SavedHabits) =>
  found.filter(
    ({ id }) => !dismissed.includes(id) && !automated.some(({ habit }) => habit.id === id),
  );

export async function habitsState(db: Db): Promise<HabitsState> {
  const saved = (await getSetting<SavedHabits>(db, SETTING.habits)) ?? NOTHING;
  return {
    enabled: saved.enabled,
    checkedAt: saved.checkedAt,
    error: saved.error,
    habits: offered(saved),
    automated: saved.automated.map(({ habit }) => habit),
  };
}

const switchSchema = z.object({ enabled: z.boolean(), timezone: z.string().max(80) });

/** Switches it on or off, from what Settings sent. Gives back what's wrong, if anything. */
export async function switchHabits(db: Db, body: unknown): Promise<string | undefined> {
  const parsed = switchSchema.safeParse(body);
  if (!parsed.success) return "Say whether it's on.";
  if (parsed.data.enabled && !(await getHome(db))) {
    return "Connect Home Assistant in Settings, Connections first.";
  }
  const saved = (await getSetting<SavedHabits>(db, SETTING.habits)) ?? NOTHING;
  const timezone = safeTimezone(parsed.data.timezone);
  await setSetting(db, SETTING.habits, { ...saved, enabled: parsed.data.enabled, timezone });
  return undefined;
}

/** Doesn't offer a habit again, or does after all. */
export async function dismissHabit(db: Db, id: string, isDismissed: boolean): Promise<void> {
  const saved = (await getSetting<SavedHabits>(db, SETTING.habits)) ?? NOTHING;
  const others = saved.dismissed.filter((other) => other !== id);
  const dismissed = isDismissed ? [...others, id] : others;
  await setSetting(db, SETTING.habits, { ...saved, dismissed });
}

/** Makes an automation of a habit in Home Assistant. The owner pressing the button is their OK. */
export async function automateHabit(db: Db, id: string): Promise<void> {
  const saved = (await getSetting<SavedHabits>(db, SETTING.habits)) ?? NOTHING;
  const habit = offered(saved).find((item) => item.id === id);
  const home = await getHome(db);
  if (!habit || !home) throw new HomeError("That habit isn't on the list any more.");
  // Home Assistant's own editor names new automations by the time they were made.
  const automationId = String(Date.now());
  await callHome(home, `/api/config/automation/config/${automationId}`, {
    method: "POST",
    body: {
      alias: habit.name,
      description: "Made by Alfred, from what you did yourself on most days.",
      triggers: [{ trigger: "time", at: `${habit.time}:00` }],
      conditions: habit.onlyWeekdays
        ? [{ condition: "time", weekday: ["mon", "tue", "wed", "thu", "fri"] }]
        : [],
      actions: [{ action: habit.service, target: { entity_id: habit.entities } }],
      mode: "single",
    },
  });
  const automated = [...saved.automated, { habit, automationId }];
  await setSetting(db, SETTING.habits, { ...saved, automated });
}

/** Takes the automation away again. */
export async function undoHabit(db: Db, id: string): Promise<void> {
  const saved = (await getSetting<SavedHabits>(db, SETTING.habits)) ?? NOTHING;
  const made = saved.automated.find(({ habit }) => habit.id === id);
  const home = await getHome(db);
  if (!made || !home) throw new HomeError("Alfred has no automation for that any more.");
  try {
    await callHome(home, `/api/config/automation/config/${made.automationId}`, {
      method: "DELETE",
    });
  } catch (error) {
    // Deleted in Home Assistant already is as good as undone.
    if (!/not found/i.test((error as Error).message)) throw error;
  }
  const automated = saved.automated.filter((other) => other !== made);
  await setSetting(db, SETTING.habits, { ...saved, automated });
}

export function startHabits(db: Db): void {
  const check = () =>
    void checkHabits(db).catch((error) =>
      console.error("[alfred] couldn't look for habits at home:", error),
    );
  setInterval(check, CHECK_EVERY_MS).unref();
  check();
}
