/** How often a scheduled prompt runs: at `time` each day, each weekday, one day a week, or each hour at that minute. */
export type ScheduleRepeat = "day" | "weekdays" | "week" | "hour";

/** What the owner sets for a scheduled prompt. */
export type ScheduleInput = {
  name: string;
  prompt: string;
  repeat: ScheduleRepeat;
  /** "07:30", in `timezone`. */
  time: string;
  /** 0 for Sunday to 6 for Saturday; only used when `repeat` is "week". */
  weekday: number;
  timezone: string;
  enabled: boolean;
  /** Send the answer only when Alfred judges that something in it needs the owner. */
  onlyWhenNeeded: boolean;
};

export type ScheduleRecord = ScheduleInput & {
  id: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  /** The chat the last run wrote its answer in. */
  lastChatId: string | null;
  lastError: string | null;
  /** The last run's answer needed nothing, so no notification went. */
  lastQuiet: boolean;
};
