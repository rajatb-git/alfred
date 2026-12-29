import { type ReminderRecord, type RepeatUnit, repeatWords } from "@alfred/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PencilIcon, XIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { whenWords } from "@/features/tools/reminders/ReminderCards";
import { useLivelyList } from "@/hooks/use-lively-list";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { browserTimezone } from "@/stores/chat-settings";
import { Field, OpensForm, Section } from "./parts";

const REPEATS: Record<RepeatUnit | "days", string> = {
  day: "Every day",
  weekday: "On weekdays",
  days: "On certain days",
  week: "Every week",
  month: "Every month",
  year: "Every year",
};
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Sets a new reminder, or changes one. */
function ReminderForm({ reminder, onDone }: { reminder?: ReminderRecord; onDone?: () => void }) {
  const client = useQueryClient();
  const [text, setText] = useState(reminder?.text ?? "");
  const [starts, setStarts] = useState(reminder?.starts ?? "");
  const [repeat, setRepeat] = useState<RepeatUnit | "days" | "">(
    reminder?.days ? "days" : (reminder?.unit ?? ""),
  );
  const [days, setDays] = useState(reminder?.days ?? []);
  const save = useMutation({
    mutationFn: () => {
      const unit = repeat === "days" ? "day" : repeat;
      const body = {
        text,
        starts,
        timezone: browserTimezone(),
        ...(unit && { unit }),
        ...(repeat === "days" && { days }),
        // "Every 2 weeks" was asked for in a chat, and the form has no box for the 2.
        ...(reminder?.unit === unit && repeat !== "days" && { every: reminder.every }),
      };
      return reminder
        ? api<ReminderRecord>(`/api/reminders/${reminder.id}`, jsonBody(body, "PUT"))
        : api<ReminderRecord>("/api/reminders", jsonBody(body));
    },
    onSuccess: (saved) => {
      toast.success(`Reminder set for ${whenWords(saved.nextAt)}`);
      setText("");
      setStarts("");
      setRepeat("");
      setDays([]);
      void client.invalidateQueries({ queryKey: queryKeys.reminders });
      onDone?.();
    },
    onError: (error) => toast.error(error.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <form onSubmit={submit} className="mt-3 grid items-end gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Field label="Remind me to">
          {(id) => (
            <Input
              id={id}
              required
              autoFocus={Boolean(reminder)}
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
            value={repeat}
            onChange={(e) => setRepeat(e.target.value as RepeatUnit | "days" | "")}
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
      {repeat === "days" && (
        <fieldset className="flex flex-wrap gap-1.5 sm:col-span-2">
          <legend className="sr-only">Days</legend>
          {DAYS.map((name, day) => (
            <label
              key={name}
              className={cn(
                "border-input has-focus-visible:ring-ring/50 cursor-pointer rounded-full border px-3 py-1.5 text-sm has-focus-visible:ring-2",
                days.includes(day) && "bg-brass/20 border-brass/60",
              )}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={days.includes(day)}
                onChange={({ target }) =>
                  setDays(
                    target.checked
                      ? [...days, day].toSorted()
                      : days.filter((other) => other !== day),
                  )
                }
              />
              {name}
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex gap-2">
        <Button type="submit" variant="outline" disabled={save.isPending}>
          {reminder ? "Save" : "Set reminder"}
        </Button>
        {onDone && (
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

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
  const [editing, setEditing] = useState<string>();
  const remove = useMutation({
    mutationFn: ({ id }: ReminderRecord) => api(`/api/reminders/${id}`, { method: "DELETE" }),
    onSuccess: (_gone, reminder) => {
      void changed();
      toast("Reminder removed", {
        description: reminder.text,
        action: {
          label: "Undo",
          onClick: () =>
            void api("/api/reminders", jsonBody(reminder)).then(changed).catch(onError),
        },
      });
    },
    onError,
  });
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
            className="border-border/70 flex items-start gap-1 border-b py-2.5 text-sm last:border-b-0"
          >
            {editing === reminder.id ? (
              <div className="flex-1">
                <ReminderForm reminder={reminder} onDone={() => setEditing(undefined)} />
              </div>
            ) : (
              <>
                <div className="me-2 min-w-0 flex-1">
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
                  aria-label={`Change the reminder “${reminder.text}”`}
                  onClick={() => setEditing(reminder.id)}
                >
                  <PencilIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground size-8 pointer-coarse:size-10 shrink-0"
                  aria-label={`Remove the reminder “${reminder.text}”`}
                  onClick={() => remove.mutate(reminder)}
                >
                  <XIcon />
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
      <OpensForm label="Add a reminder">
        <ReminderForm />
      </OpensForm>
    </Section>
  );
}
