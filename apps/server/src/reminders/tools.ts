import type { ReminderListResult, ReminderResult, ScheduleRecord } from "@alfred/shared";
import { repeatWords, TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { readContext } from "../agent/context";
import { registerToolset } from "../agent/toolsets";
import { daysLeftOut, doubtAbout } from "../lib/said-when";
import { isoDate, localParts, localStamp, parseWhen } from "../lib/zoned-time";
import { countSubscriptions } from "../push/push";
import { createSchedule, deleteSchedule, listSchedules } from "../schedules/store";
import { services } from "../services";
import { addReminder, hasReminder, listReminders, removeReminder } from "./store";

const NO_DEVICE =
  "No phone or browser gets Alfred's notifications yet, so this won't reach you. You can turn them on in Settings, Notifications.";
/** The chat and the reminder that was doubted last, so that he can stand by it. */
let doubted = "";
const DAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

/** The wall-clock time at an instant, as 2026-12-22T18:00. */
function wallClock(ms: number, timezone: string): string {
  const parts = localParts(ms, timezone);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${isoDate(parts)}T${two(parts.hour)}:${two(parts.minute)}`;
}

export const remindersAddTool = createTool({
  id: TOOL.remindersAdd,
  description:
    "Remind the owner of something at a time, with a notification on their phone. It can repeat. Work the time out from now, which is in your instructions. To change a reminder, give the id of the old one in replaces.",
  inputSchema: z.object({
    text: z
      .string()
      .min(2)
      .max(300)
      .describe('What to remind them of, such as "Take the bins out"'),
    at: z.string().describe("The first time, on their clock, as 2026-12-22T18:00"),
    unit: z
      .enum(["day", "weekday", "week", "month", "year"])
      .optional()
      .describe("Only for one that repeats. weekday is Monday to Friday"),
    every: z.number().int().min(1).max(100).optional().describe("2 with week is every two weeks"),
    days: z
      .array(z.enum(DAYS))
      .optional()
      .describe("With day: only on these days, such as all but one, or two days a week"),
    replaces: z.string().optional().describe("The id of the reminder this one takes the place of"),
  }),
  execute: async (input, { requestContext }): Promise<ReminderResult> => {
    const { db } = services();
    const { threadId, timezone, said = "" } = readContext(requestContext);
    try {
      // They mean the owner's clock, also when they write it as a time in UTC.
      const { ms, date } = parseWhen(input.at.replace(/(\.\d+)?Z$/i, ""), timezone);
      if (date) return { error: "Say what time of day, such as 2026-12-22T09:00." };
      const { text, replaces } = input;
      const starts = wallClock(ms, timezone);
      if (replaces && !(await hasReminder(db, replaces))) {
        return { error: "There's no reminder with that id. Look it up with reminders_list." };
      }
      let { every, unit } = input;
      let days = input.days?.map((day) => DAYS.indexOf(day));
      if (days?.length) [every, unit] = [1, "day"];
      const doubt = doubtAbout(said, starts, Boolean(unit), Date.now(), timezone);
      const asked = `${threadId} ${starts} ${unit} ${days}`;
      if (doubt && doubted !== asked) {
        doubted = asked;
        return {
          error: `${doubt}\nNothing is set yet. Look at what they said again. If yours was wrong, call this with the right one. If it was right, call it again exactly as it was. If it isn't clear, ask them.`,
        };
      }
      const leftOut = daysLeftOut(said);
      if (leftOut.length && (unit === "day" || unit === "weekday")) {
        const all =
          unit === "weekday" || /\bweekdays?\b/i.test(said)
            ? [1, 2, 3, 4, 5]
            : [0, 1, 2, 3, 4, 5, 6];
        days = (days ?? all).filter((day) => !leftOut.includes(day));
        unit = "day";
      }
      const reminder = await addReminder(
        db,
        { text, starts, timezone, every, unit, ...(days?.length && { days: days.toSorted() }) },
        replaces,
      );
      if (!reminder) {
        return { error: `That time has passed. It's ${wallClock(Date.now(), timezone)} now.` };
      }
      return {
        reminder,
        // A small model reads the time in the record wrong, as that's in UTC.
        when: localStamp(reminder.nextAt, timezone) + repeatWords(reminder),
        ...(doubt && { doubt }),
        ...((await countSubscriptions(db)) ? {} : { warning: NO_DEVICE }),
      };
    } catch (error) {
      return { error: (error as Error).message };
    }
  },
});

export const remindersPromptTool = createTool({
  id: TOOL.remindersPrompt,
  description:
    "Do something for the owner on a schedule and send them the answer: look something up, check mail or the calendar, or sum something up. Only when it needs you to do something; a plain reminder is reminders_add.",
  inputSchema: z.object({
    name: z.string().min(2).max(80),
    prompt: z
      .string()
      .min(5)
      .max(4000)
      .describe("What to do each time, written as the owner would ask it in a new chat"),
    repeat: z.enum(["day", "weekdays", "week", "hour"]),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time such as 07:30"),
    weekday: z.number().int().min(0).max(6).optional().describe("For week: 0 is Sunday"),
  }),
  execute: async (
    input,
    { requestContext },
  ): Promise<{ prompt?: ScheduleRecord; warning?: string }> => {
    const { db } = services();
    const prompt = await createSchedule(db, {
      ...input,
      weekday: input.weekday ?? 1,
      timezone: readContext(requestContext).timezone,
      enabled: true,
      onlyWhenNeeded: false,
    });
    return { prompt, ...((await countSubscriptions(db)) ? {} : { warning: NO_DEVICE }) };
  },
});

export const remindersListTool = createTool({
  id: TOOL.remindersList,
  description: "List the owner's reminders and what Alfred does for them on a schedule.",
  inputSchema: z.object({}),
  execute: async (_input, { requestContext }): Promise<ReminderListResult> => {
    const { db } = services();
    const { timezone } = readContext(requestContext);
    return {
      reminders: (await listReminders(db)).map((reminder) => ({
        ...reminder,
        when: localStamp(reminder.nextAt, timezone) + repeatWords(reminder),
      })),
      prompts: (await listSchedules(db)).map(({ id, name, nextRunAt }) => ({
        id,
        name,
        when: nextRunAt ? localStamp(nextRunAt, timezone) : "paused",
      })),
    };
  },
});

const CHANGES = /\b(change|move|make|push|switch|shift|reschedule|postpone)\b/i;
const REMOVES = /\b(remove|delete|cancel|drop|clear|forget|get rid|take off|don['’]t need)\b/i;

export const remindersRemoveTool = createTool({
  id: TOOL.remindersRemove,
  description: "Remove a reminder or something done on a schedule, by its id from reminders_list.",
  inputSchema: z.object({ id: z.string() }),
  execute: async (
    { id },
    { requestContext },
  ): Promise<{ removed: boolean; what?: string; error?: string }> => {
    const { db } = services();
    const { said = "" } = readContext(requestContext);
    if (CHANGES.test(said) && !REMOVES.test(said)) {
      return {
        removed: false,
        error:
          "They asked for a change, so nothing was removed.\nCall reminders_add with the new time, and this id in replaces.",
      };
    }
    const { text: what } = (await listReminders(db)).find((reminder) => reminder.id === id) ?? {};
    const removed = (await removeReminder(db, id)) || (await deleteSchedule(db, id));
    return removed ? { removed, what } : { removed, error: "There's no reminder with that id." };
  },
});

registerToolset({
  id: "reminders",
  summary:
    "reminders at a time or in some minutes, and anything to do or tell the owner every day, every Sunday evening or on any other schedule: add, list, remove. Not for shopping lists or to-dos",
  words: /\b(remind me|reminders?)\b/i,
  describe: () =>
    "reminders_*: reminders_add sends the owner a line of text at a time; reminders_prompt has you do something on a schedule and send the answer. Say back the day and time you set, as `when` has it. To change one, add it with the new time and the old one's id in replaces. A to-do without a time belongs in tasks instead.",
  tools: () => ({
    [TOOL.remindersAdd]: remindersAddTool,
    [TOOL.remindersPrompt]: remindersPromptTool,
    [TOOL.remindersList]: remindersListTool,
    [TOOL.remindersRemove]: remindersRemoveTool,
  }),
});
