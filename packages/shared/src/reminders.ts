export type RepeatUnit = "day" | "weekday" | "week" | "month" | "year";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** ", then every 2 weeks" or ", then every Monday and Friday", or nothing for one that comes once. */
export function repeatWords({
  every = 1,
  unit,
  days,
}: Pick<ReminderRecord, "every" | "unit" | "days">) {
  if (!unit) return "";
  if (days) {
    const names = days.map((day) => DAY_NAMES[day]);
    return `, then every ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]}`;
  }
  return `, then every ${every === 1 ? unit : `${every} ${unit}s`}`;
}

/** A line of text that goes to the phone at its time. */
export type ReminderRecord = {
  id: string;
  text: string;
  /** Every 2 weeks is `every: 2, unit: "week"`; neither for one that comes once. */
  every?: number;
  unit?: RepeatUnit;
  /** The days of the week it comes on, 0 for Sunday, with `unit: "day"`. */
  days?: number[];
  /** The first time, on the owner's clock, as 2026-12-22T18:00. */
  starts: string;
  nextAt: string;
  timezone: string;
};

export type ReminderResult = {
  reminder?: ReminderRecord;
  /** Its time and how it repeats, in words. */
  when?: string;
  /** Why it may not be the time that was meant, when the model stood by it. */
  doubt?: string;
  /** Set when no phone or browser would get it. */
  warning?: string;
  error?: string;
};

export type ReminderListResult = {
  reminders: (ReminderRecord & { when: string })[];
  prompts: { id: string; name: string; when: string }[];
};
