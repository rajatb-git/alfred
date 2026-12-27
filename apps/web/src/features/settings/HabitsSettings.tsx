import type { HabitsState, HomeHabit } from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { HouseIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useHabits } from "@/features/connections/queries";
import { HabitList } from "@/features/tools/home/HabitsCard";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { MailSwitch } from "./MailSwitch";
import { PageHeading, Section } from "./parts";

type Change = { habit: HomeHabit; do: "automate" | "undo" | "dismiss" | "offer" };

export function HabitsSettings() {
  const client = useQueryClient();
  const { data, error } = useHabits();
  const [dismissed, setDismissed] = useState<HomeHabit | null>(null);
  const change = useMutation({
    mutationFn: ({ habit, ...body }: Change) =>
      api<HabitsState>(`/api/habits/${encodeURIComponent(habit.id)}`, jsonBody(body, "PATCH")),
    onSuccess: (state, { habit, do: done }) => {
      client.setQueryData(queryKeys.habits, state);
      setDismissed(done === "dismiss" ? habit : null);
    },
  });
  return (
    <div>
      <PageHeading
        title="Home habits"
        more={
          <>
            <p>
              Alfred looks through two weeks of what Home Assistant logged for lights, switches,
              fans, blinds and locks you work yourself at about the same time most days. What your
              automations do doesn't count. He tells you once of each one he finds.
            </p>
            <p>
              Nothing is automated until you press the button. The automation is made in Home
              Assistant, where you can change it. He never offers to unlock or open anything.
            </p>
          </>
        }
      >
        What you do at home most days, that Alfred could do for you.
      </PageHeading>
      <MailSwitch
        path="/api/habits"
        queryKey={queryKeys.habits}
        watch={data}
        label="Look for habits at home"
        firstLook="The first look takes a moment."
        busyLabel="Looking"
      />
      {error && <p className="text-rose mt-4 text-sm">Couldn't load habits: {error.message}</p>}
      {change.isError && (
        <p role="alert" className="text-rose mt-4 text-sm">
          {change.error.message}
        </p>
      )}
      {dismissed && (
        <p role="status" className="text-muted-foreground mt-4 text-sm">
          Alfred won't offer that again.{" "}
          <button
            type="button"
            className="text-foreground underline underline-offset-4"
            onClick={() => change.mutate({ habit: dismissed, do: "offer" })}
          >
            Undo
          </button>
        </p>
      )}
      {data?.enabled && (
        <Section title="Shall Alfred do these?">
          {data.habits.length ? (
            <HabitList
              habits={data.habits}
              action={(habit) => (
                <span className="flex shrink-0 items-center">
                  <Button
                    size="sm"
                    disabled={change.isPending}
                    aria-label={`Automate: ${habit.name}`}
                    onClick={() => change.mutate({ habit, do: "automate" })}
                  >
                    Automate it
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground size-8 pointer-coarse:size-10"
                    aria-label={`Don't offer: ${habit.name}`}
                    title="No, thanks"
                    disabled={change.isPending}
                    onClick={() => change.mutate({ habit, do: "dismiss" })}
                  >
                    <XIcon />
                  </Button>
                </span>
              )}
            />
          ) : (
            <p className="text-muted-foreground mt-1 max-w-prose text-sm">
              Nothing stands out yet. It takes at least a week of doing something at about the same
              time.
            </p>
          )}
        </Section>
      )}
      {data && data.automated.length > 0 && (
        <Section title="Automated by Alfred">
          <ul className="mt-2">
            {data.automated.map((habit) => (
              <li
                key={habit.id}
                className="border-border/70 flex items-center gap-3 border-b py-2.5 text-sm last:border-b-0"
              >
                <HouseIcon aria-hidden className="text-brass size-4 shrink-0" />
                <span className="text-foreground min-w-0 flex-1">
                  {habit.name}
                  {habit.onlyWeekdays && ", on weekdays"}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={change.isPending}
                  aria-label={`Undo: ${habit.name}`}
                  onClick={() => change.mutate({ habit, do: "undo" })}
                >
                  Undo
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
