import type { ReminderRecord, RepeatUnit } from "@alfred/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { XIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { repeatWords, whenWords } from "@/features/tools/reminders/ReminderCards";
import { useLivelyList } from "@/hooks/use-lively-list";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { browserTimezone } from "@/stores/chat-settings";
import { Field, OpensForm, Section } from "./parts";

const REPEATS: Record<RepeatUnit, string> = {
  day: "Every day",
  weekday: "On weekdays",
  week: "Every week",
  month: "Every month",
  year: "Every year",
};

/** The reminders that are set, and a line to add one. */
export function Reminders() {
  const client = useQueryClient();
  const reminders = useQuery({
    queryKey: queryKeys.reminders,
    queryFn: () => api<ReminderRecord[]>("/api/reminders"),
    refetchInterval: 15_000,
  });
  const changed = () => client.invalidateQueries({ queryKey: queryKeys.reminders });
  const onError = (error: Error) => toast.error(error.message);
  const [text, setText] = useState("");
  const [starts, setStarts] = useState("");
  const [unit, setUnit] = useState<RepeatUnit | "">("");
  const add = useMutation({
    mutationFn: () =>
      api<ReminderRecord>(
        "/api/reminders",
        jsonBody({ text, starts, timezone: browserTimezone(), ...(unit ? { unit } : {}) }),
      ),
    onSuccess: (reminder) => {
      toast.success(`Reminder set for ${whenWords(reminder.nextAt)}`);
      setText("");
      setStarts("");
      setUnit("");
      void changed();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/reminders/${id}`, { method: "DELETE" }),
    onSuccess: () => void changed(),
    onError,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    add.mutate();
  };
  const rows = useLivelyList();
  return (
    <Section title="Reminders">
      {reminders.data?.length === 0 && (
        <p className="text-muted-foreground mt-1 text-sm">
          None set. In a chat, or out loud, try “remind me at 6 to take the bins out”.
        </p>
      )}
      <ul ref={rows} className="mt-1">
        {reminders.data?.map((reminder) => (
          <li
            key={reminder.id}
            className="border-border/70 flex items-start gap-3 border-b py-2.5 text-sm last:border-b-0"
          >
            <div className="min-w-0 flex-1">
              <p className="text-foreground [overflow-wrap:anywhere]">{reminder.text}</p>
              <p className="text-muted-foreground">
                {whenWords(reminder.nextAt).replace(/^t/, "T")}
                {repeatWords(reminder)}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground size-8 pointer-coarse:size-10 shrink-0"
              aria-label={`Remove the reminder “${reminder.text}”`}
              onClick={() => remove.mutate(reminder.id)}
            >
              <XIcon />
            </Button>
          </li>
        ))}
      </ul>
      <OpensForm label="Add a reminder">
        <form onSubmit={submit} className="mt-3 grid items-end gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="Remind me to">
              {(id) => (
                <Input
                  id={id}
                  required
                  maxLength={300}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label="When">
            {(id) => (
              <Input
                id={id}
                type="datetime-local"
                required
                value={starts}
                onChange={(e) => setStarts(e.target.value)}
              />
            )}
          </Field>
          <Field label="How often">
            {(id) => (
              <select
                id={id}
                value={unit}
                onChange={(e) => setUnit(e.target.value as RepeatUnit | "")}
                className="border-input bg-background/60 h-9 w-full rounded-md border px-2 text-sm"
              >
                <option value="">Once</option>
                {Object.entries(REPEATS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Button type="submit" variant="outline" disabled={add.isPending} className="w-fit">
            Set reminder
          </Button>
        </form>
      </OpensForm>
    </Section>
  );
}
