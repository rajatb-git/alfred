import type { HabitsResult, HomeHabit } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { HouseIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Line, Problem, Waiting } from "@/features/tools/web/parts";
import { useLivelyList } from "@/hooks/use-lively-list";

/** What the owner does at home most days. */
export function HabitList({
  habits,
  action,
}: {
  habits: HomeHabit[];
  action?: (habit: HomeHabit) => ReactNode;
}) {
  const rows = useLivelyList();
  return (
    <ul ref={rows} className="mt-2">
      {habits.map((habit) => (
        <li
          key={habit.id}
          className="border-border/70 flex flex-wrap items-center justify-end gap-x-3 gap-y-2 border-b py-3 last:border-b-0"
        >
          <p className="text-foreground min-w-56 flex-1 text-sm">{habit.says}</p>
          {action?.(habit)}
        </li>
      ))}
    </ul>
  );
}

/** home_habits: what could be automated. */
export const HabitsCard: ToolCallMessagePartComponent<Record<string, never>, HabitsResult> = ({
  result,
  status,
}) => {
  const icon = <HouseIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking for habits at home
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  if (!result.habits?.length) return <Line icon={icon}>{result.note}</Line>;
  return (
    <section
      aria-label="What you do most days"
      className="glass-strong border-glass-border my-2 rounded-2xl border px-4 pt-3.5 pb-3 sm:px-5"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <HouseIcon className="size-3.5" />
        What you do most days
      </p>
      <HabitList habits={result.habits} />
    </section>
  );
};
