import type {
  ReminderListResult,
  ReminderRecord,
  ReminderResult,
  ScheduleRecord,
} from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { AlarmClockIcon, CalendarClockIcon } from "lucide-react";
import { describeSchedule } from "@/features/settings/SchedulesSettings";
import { Line, Problem, Waiting } from "@/features/tools/web/parts";

/** "today at 6:00 PM", "tomorrow at …", or "Tue, Jun 1 at …". */
export function whenWords(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (at.toDateString() === now.toDateString()) return `today at ${time}`;
  if (at.toDateString() === tomorrow.toDateString()) return `tomorrow at ${time}`;
  const day = at.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
  return `${day} at ${time}`;
}

/** ", then every 2 weeks", or nothing for one that comes once. */
export const repeatWords = ({ every = 1, unit }: ReminderRecord) =>
  unit ? `, then every ${every === 1 ? unit : `${every} ${unit}s`}` : "";

/** reminders_add: what was set, and for when. */
export const ReminderCard: ToolCallMessagePartComponent<{ text?: string }, ReminderResult> = ({
  result,
  status,
}) => {
  const icon = <AlarmClockIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Setting a reminder
      </Waiting>
    );
  }
  const { reminder, warning, error } = result;
  if (error || !reminder) return <Problem icon={icon}>No reminder was set: {error}</Problem>;
  return (
    <Line icon={icon}>
      <span className="text-foreground">{reminder.text}</span>, {whenWords(reminder.nextAt)}
      {repeatWords(reminder)}
      {warning && <span className="text-rose"> {warning}</span>}
    </Line>
  );
};

/** reminders_prompt: what Alfred will do, and when. */
export const PromptCard: ToolCallMessagePartComponent<
  { name?: string },
  { prompt?: ScheduleRecord; warning?: string; error?: string }
> = ({ result, status }) => {
  const icon = <CalendarClockIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Setting up a scheduled prompt
      </Waiting>
    );
  }
  const { prompt, warning, error } = result;
  if (error || !prompt) return <Problem icon={icon}>It wasn't scheduled: {error}</Problem>;
  return (
    <Line icon={icon}>
      <span className="text-foreground">{prompt.name}</span>: {describeSchedule(prompt)}
      {warning && <span className="text-rose"> {warning}</span>}
    </Line>
  );
};

/** reminders_list: a quiet line, as the answer lists them. */
export const ReminderListCard: ToolCallMessagePartComponent<
  Record<string, never>,
  ReminderListResult
> = ({ result, status }) => {
  const icon = <AlarmClockIcon />;
  return result ? (
    <Line icon={icon}>Looked at your reminders</Line>
  ) : (
    <Waiting icon={icon} status={status}>
      Looking at your reminders
    </Waiting>
  );
};

/** reminders_remove */
export const ReminderRemoveCard: ToolCallMessagePartComponent<
  { id?: string },
  { removed: boolean; error?: string }
> = ({ result, status }) => {
  const icon = <AlarmClockIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Removing a reminder
      </Waiting>
    );
  }
  return result.error ? (
    <Problem icon={icon}>{result.error}</Problem>
  ) : (
    <Line icon={icon}>Removed the reminder</Line>
  );
};
