import type { ManualRecord, UpkeepRecord, UpkeepSuggestion, UpkeepUnit } from "@alfred/shared";
import { generateText } from "ai";
import { z } from "zod";
import { all, type Db, one, run } from "../db/client";
import { newId } from "../lib/ids";
import {
  addDays,
  addUnits,
  DAY_MS,
  isoDate,
  localParts,
  parseIsoDate,
  zonedToUtc,
} from "../lib/zoned-time";
import { createChatModel, resolveDefaultModelId } from "../models/registry";
import { bestPages, pagesOf } from "./pages";
import { listManuals } from "./store";

/** Upkeep comes up in the morning, and again each week until it's done. */
const NOTIFY_HOUR = 9;
const AGAIN_AFTER_MS = 7 * DAY_MS;

export const todayIn = (timezone: string) => isoDate(localParts(Date.now(), timezone));

/** When a task is next due, counted from the day it was done, and when to say so. */
function dueAfter(from: string, every: number, unit: UpkeepUnit, timezone: string) {
  const due = addUnits(parseIsoDate(from)!, every, unit);
  let notifyAt = zonedToUtc({ ...due, hour: NOTIFY_HOUR }, timezone);
  // Overdue already: say so tomorrow morning.
  if (notifyAt <= Date.now()) {
    const tomorrow = addDays(localParts(Date.now(), timezone), 1);
    notifyAt = zonedToUtc({ ...tomorrow, hour: NOTIFY_HOUR }, timezone);
  }
  return { due: isoDate(due), notifyAt: new Date(notifyAt).toISOString() };
}

const upkeepOf = async (db: Db, id: string): Promise<UpkeepRecord | undefined> =>
  (await listManuals(db)).flatMap((manual) => manual.upkeep).find((task) => task.id === id);

/** Adds a task to a product, or changes how often it comes round. */
export async function setUpkeep(
  db: Db,
  manual: ManualRecord,
  input: { task: string; every: number; unit: UpkeepUnit; lastDone?: string; timezone: string },
): Promise<UpkeepRecord> {
  const { task, every, unit, timezone } = input;
  const known = manual.upkeep.find((item) => item.task.toLowerCase() === task.toLowerCase());
  const lastDone = input.lastDone ?? known?.lastDone;
  const { due, notifyAt } = dueAfter(lastDone ?? todayIn(timezone), every, unit, timezone);
  const id = known?.id ?? newId("upk", 8);
  await run(
    db,
    `INSERT OR REPLACE INTO upkeep (id, manual_id, task, every, unit, last_done, due, timezone, notify_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, manual.id, known?.task ?? task, every, unit, lastDone ?? null, due, timezone, notifyAt],
  );
  return (await upkeepOf(db, id))!;
}

/** Notes that a task was done, and works out when it's next due. */
export async function markDone(db: Db, id: string, on?: string): Promise<UpkeepRecord | undefined> {
  const row = await one<{ every: number; unit: UpkeepUnit; timezone: string }>(
    db,
    "SELECT * FROM upkeep WHERE id = ?",
    [id],
  );
  if (!row) return undefined;
  const done = on ?? todayIn(row.timezone);
  const { due, notifyAt } = dueAfter(done, Number(row.every), row.unit, row.timezone);
  await run(db, "UPDATE upkeep SET last_done = ?, due = ?, notify_at = ? WHERE id = ?", [
    done,
    due,
    notifyAt,
    id,
  ]);
  return upkeepOf(db, id);
}

export async function removeUpkeep(db: Db, id: string): Promise<boolean> {
  return (await run(db, "DELETE FROM upkeep WHERE id = ?", [id])) > 0;
}

/** The tasks to notify about now. Each comes up again in a week unless it's done. */
export async function takeDueUpkeep(
  db: Db,
  now: Date,
): Promise<{ id: string; product: string; task: string }[]> {
  const due = await all<{ id: string; product: string; task: string; notify_at: string }>(
    db,
    `SELECT upkeep.id, task, notify_at, product FROM upkeep
     JOIN manuals ON manuals.id = upkeep.manual_id WHERE notify_at <= ?`,
    [now.toISOString()],
  );
  for (const { id, notify_at } of due) {
    let next = Date.parse(notify_at);
    while (next <= now.getTime()) next += AGAIN_AFTER_MS;
    await run(db, "UPDATE upkeep SET notify_at = ? WHERE id = ?", [
      new Date(next).toISOString(),
      id,
    ]);
  }
  return due;
}

const SYSTEM = `You read pages of a product's manual and list the upkeep it asks for at regular times.
Answer with one JSON object and nothing else:
{"upkeep": [{"task": "Descale", "every": 3, "unit": "day" | "week" | "month" | "year", "page": 12}]}
- Only tasks the pages give a length of time for, such as "every 3 months", "weekly" or "once a year". Leave out ones that depend on use, such as "every 200 cups" or "when the light comes on".
- task is a few words starting with a verb. Keep the manual's own number and unit.
- Answer {"upkeep": []} when there are none. Never make one up.`;

const answerSchema = z.object({
  upkeep: z.array(
    z.object({
      task: z.string().trim().min(3).max(80),
      every: z.coerce.number().int().min(1).max(100),
      unit: z.enum(["day", "week", "month", "year"]),
      page: z.coerce.number().int().optional().catch(undefined),
    }),
  ),
});

const ONCE: Record<UpkeepUnit, RegExp> = {
  day: /\b(daily|each day|every day|once a day)\b/i,
  week: /\b(weekly|each week|every week|once a week)\b/i,
  month: /\b(monthly|each month|every month|once a month)\b/i,
  year: /\b(yearly|annual|annually|each year|every year|once a year|every 12 months)\b/i,
};
const NUMBERS = "zero one two three four five six seven eight nine ten eleven twelve".split(" ");

/** What a manual says to do regularly. Empty when it says nothing, or the model can't be asked. */
export async function suggestUpkeep(manual: ManualRecord): Promise<UpkeepSuggestion[]> {
  const pages = bestPages(
    await pagesOf(manual),
    "every months weeks days weekly monthly yearly regularly maintenance clean descale replace filter",
  );
  const modelId = await resolveDefaultModelId();
  if (!pages.length || !modelId) return [];
  try {
    const { text } = await generateText({
      model: createChatModel(modelId),
      system: SYSTEM,
      prompt: pages.map((p) => `[page ${p.page ?? "?"}]\n${p.text.slice(0, 3000)}`).join("\n\n"),
      maxOutputTokens: 1500,
      providerOptions: { ollama: { think: false } },
      abortSignal: AbortSignal.timeout(120_000),
    });
    const { upkeep } = answerSchema.parse(
      JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)),
    );
    const known = new Set(manual.upkeep.map(({ task }) => task.toLowerCase()));
    return upkeep.filter(({ task, every, unit, page }) => {
      // An interval the page doesn't state was made up.
      const stated =
        every === 1
          ? ONCE[unit]
          : new RegExp(`\\b(${every}|${NUMBERS[every] ?? every})[\\s-]*${unit}`, "i");
      const from = pages.filter((p) => !page || p.page === page);
      return !known.has(task.toLowerCase()) && from.some((p) => stated.test(p.text));
    });
  } catch {
    return [];
  }
}
