import type { Brief, BriefSection } from "@alfred/shared";
import { generateText } from "ai";
import type { Db } from "../db/client";
import { isoDate, localParts } from "../lib/zoned-time";
import { createChatModel, resolveDefaultModelId } from "../models/registry";
import { sendPush } from "../push/push";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { birthdaysState } from "./birthdays";
import { collect } from "./collect";
import { leaveState } from "./leave";

export type SavedBrief = {
  enabled: boolean;
  /** When it comes, on the owner's clock, as 07:00. */
  time: string;
  timezone: string;
  /** The last day it went out, and how it opened. */
  sentOn?: string;
  opening?: string;
};
export const NO_BRIEF: SavedBrief = { enabled: false, time: "07:00", timezone: "UTC" };

const CHECK_EVERY_MS = 60_000;
/** Alfred was off when it was due: later than this, the morning has gone. */
const LATEST_MINUTES = 4 * 60;
const MODEL_PATIENCE_MS = 60_000;

const SYSTEM = `You open the owner's morning brief with one sentence, as their butler.
Say what matters most today, from the list you're given and nothing else: what's urgent first, then what has a set time.
Use at most 25 words. Copy names, times and amounts exactly. Never add advice, a greeting, or anything that isn't in the list.`;

/** What the day holds, counted, for when the model can't be asked or made something up. */
function plainOpening(sections: BriefSection[]): string {
  if (!sections.length) return "There's nothing that needs you today.";
  const urgent = sections.flatMap(({ lines }) => lines).find(({ isUrgent }) => isUrgent);
  if (urgent) return urgent.text;
  // A medicine at 6 comes before the lunch in the calendar.
  const ahead = sections
    .filter(({ title }) => ["Calendar", "Travel", "To do"].includes(title))
    .flatMap(({ lines }) => lines)
    .filter(({ at }) => at && Date.parse(at) > Date.now())
    .sort((a, b) => a.at!.localeCompare(b.at!));
  if (ahead.length) {
    const count = ahead.length === 1 ? "one thing" : `${ahead.length} things`;
    // Of a flight, its time and when to leave. The rest is right below.
    const first = ahead[0]!.text
      .split(/(?<=\.) /)
      .slice(0, 2)
      .join(" ")
      .replace(/\.$/, "");
    return `You have ${count} ahead of you today. First, ${first}.`;
  }
  return sections[0]!.lines[0]!.text;
}

const factsOf = (sections: BriefSection[]) =>
  sections
    .map(({ title, lines }) => `${title}:\n${lines.map(({ text }) => `- ${text}`).join("\n")}`)
    .join("\n\n");

/** Whether all names and numbers of a sentence are in the day. */
function isReal(said: string, sections: BriefSection[]): boolean {
  const known = new Set(
    factsOf(sections)
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu),
  );
  // The first word has a capital whatever it is.
  const claims = said.replace(/^\S+/, "").match(/\p{Lu}[\p{L}\p{N}]+|\p{N}+/gu) ?? [];
  return claims.every((word) => known.has(word.toLowerCase()));
}

/** One sentence from the model about the day, kept only if all its names and numbers are real. */
export async function openingFor(sections: BriefSection[]): Promise<string> {
  const plain = plainOpening(sections);
  const modelId = sections.length ? await resolveDefaultModelId() : undefined;
  if (!modelId) return plain;
  try {
    const { text } = await generateText({
      model: createChatModel(modelId),
      system: SYSTEM,
      prompt: factsOf(sections),
      maxOutputTokens: 200,
      providerOptions: { ollama: { think: false } },
      abortSignal: AbortSignal.timeout(MODEL_PATIENCE_MS),
    });
    const said = text.trim().replace(/^"|"$/g, "").replace(/\s+/g, " ");
    return said && said.length < 260 && isReal(said, sections) ? said : plain;
  } catch {
    return plain;
  }
}

/** Today's page. What's on it is read afresh, so it stays right through the day. */
export async function readBrief(db: Db, timezone: string): Promise<Brief> {
  const saved = (await getSetting<SavedBrief>(db, SETTING.brief)) ?? NO_BRIEF;
  const { day, sections, problems } = await collect(db, timezone);
  // This morning's sentence, until a flight's time or something else in it has changed.
  const morning = saved.sentOn === day ? saved.opening : undefined;
  const isUrgent = sections.some(({ lines }) => lines.some((line) => line.isUrgent));
  return {
    day,
    opening: morning && !isUrgent && isReal(morning, sections) ? morning : plainOpening(sections),
    sections,
    problems,
    settings: { enabled: saved.enabled, time: saved.time },
    notices: { leave: await leaveState(db), birthdays: await birthdaysState(db) },
  };
}

/** Sends the brief when it's time, once a day. */
export async function sendBrief(db: Db): Promise<void> {
  const saved = await getSetting<SavedBrief>(db, SETTING.brief);
  if (!saved?.enabled) return;
  const now = localParts(Date.now(), saved.timezone);
  const day = isoDate(now);
  const [hour = 0, minute = 0] = saved.time.split(":").map(Number);
  const late = now.hour * 60 + now.minute - (hour * 60 + minute);
  if (saved.sentOn === day || late < 0 || late > LATEST_MINUTES) return;
  const { sections } = await collect(db, saved.timezone);
  const opening = await openingFor(sections);
  // Read again, as the owner may have changed it meanwhile.
  const latest = (await getSetting<SavedBrief>(db, SETTING.brief)) ?? saved;
  await setSetting(db, SETTING.brief, { ...latest, sentOn: day, opening });
  if (!sections.length || !latest.enabled) return;
  const weekday = new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
  });
  await sendPush(db, { title: `Your ${weekday}`, body: opening, url: "/today", tag: "brief" });
}

export function startBrief(db: Db): void {
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    await sendBrief(db).catch((error) =>
      console.error("[alfred] couldn't send the morning brief:", error),
    );
    busy = false;
  };
  setInterval(check, CHECK_EVERY_MS).unref();
  void check();
}
