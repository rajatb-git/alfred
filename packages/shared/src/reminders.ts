export type RepeatUnit = "day" | "weekday" | "week" | "month" | "year";

/** A line of text that goes to the phone at its time. */
export type ReminderRecord = {
  id: string;
  text: string;
  /** Every 2 weeks is `every: 2, unit: "week"`; neither for one that comes once. */
  every?: number;
  unit?: RepeatUnit;
  nextAt: string;
  timezone: string;
};

export type ReminderResult = {
  reminder?: ReminderRecord;
  /** Set when no phone or browser would get it. */
  warning?: string;
  error?: string;
};

export type ReminderListResult = {
  reminders: (ReminderRecord & { when: string })[];
  prompts: { id: string; name: string; when: string }[];
};
