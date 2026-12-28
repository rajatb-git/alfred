import type { ScheduleInput, ScheduleRecord, ScheduleRepeat } from "@alfred/shared";
import { useAui } from "@assistant-ui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { showChat } from "@/features/trips/route";
import { useFocusOnClose } from "@/hooks/use-focus-on-close";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { browserTimezone } from "@/stores/chat-settings";
import { Field, PageHeading, Section, timeAgo } from "./parts";
import { Reminders } from "./Reminders";
import { openSettings } from "./route";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const REPEATS: Record<ScheduleRepeat, string> = {
  day: "Every day",
  weekdays: "On weekdays",
  week: "Once a week",
  hour: "Every hour",
};

/** "7:30 AM" for "07:30", in the browser's way of writing times. */
const clock = (time: string) => {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  return new Date(2000, 0, 1, hour, minute).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
};

/** "Weekdays at 7:30 AM", "Mondays at 7:30 AM", "Every hour, 15 minutes past". */
export function describeSchedule(schedule: Pick<ScheduleInput, "repeat" | "time" | "weekday">) {
  const at = clock(schedule.time);
  if (schedule.repeat === "hour") {
    const minute = Number(schedule.time.split(":")[1]);
    return minute ? `Every hour, ${minute} minutes past` : "Every hour, on the hour";
  }
  if (schedule.repeat === "weekdays") return `Weekdays at ${at}`;
  if (schedule.repeat === "week") return `${DAYS[schedule.weekday]}s at ${at}`;
  return `Every day at ${at}`;
}

/** When a schedule runs next: "today at 7:30 AM", "tomorrow at …", or "on Mon at …". */
export function nextLine(iso: string, now = new Date()) {
  const next = new Date(iso);
  const time = next.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (next.toDateString() === now.toDateString()) return `today at ${time}`;
  if (next.toDateString() === tomorrow.toDateString()) return `tomorrow at ${time}`;
  return `on ${next.toLocaleDateString(undefined, { weekday: "short" })} at ${time}`;
}

const blank = (): ScheduleInput => ({
  name: "",
  prompt: "",
  repeat: "day",
  time: "07:30",
  weekday: 1,
  timezone: browserTimezone(),
  enabled: true,
  onlyWhenNeeded: false,
});

function useSchedulesChanged() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: queryKeys.schedules });
}

export function SchedulesSettings() {
  const schedules = useQuery({
    queryKey: queryKeys.schedules,
    queryFn: () => api<ScheduleRecord[]>("/api/schedules"),
    refetchInterval: 15_000,
  });
  const push = useQuery({
    queryKey: ["push"],
    queryFn: () => api<{ devices: number }>("/api/push"),
  });
  const changed = useSchedulesChanged();
  const [editing, setEditing] = useState<{ id?: string; draft: ScheduleInput } | null>(null);
  const addRef = useFocusOnClose<HTMLButtonElement>(editing !== null && !editing.id);

  const save = useMutation({
    mutationFn: ({ id, draft }: { id?: string; draft: ScheduleInput }) =>
      api<ScheduleRecord>(
        id ? `/api/schedules/${id}` : "/api/schedules",
        jsonBody({ ...draft, timezone: browserTimezone() }, id ? "PUT" : "POST"),
      ),
    onSuccess: (_saved, { id }) => {
      setEditing(null);
      toast.success(id ? "Schedule saved" : "Schedule added");
      void changed();
    },
    onError: (error) => toast.error(error.message),
  });

  const list = schedules.data ?? [];
  return (
    <div>
      <PageHeading
        title="Reminders and schedules"
        more={
          <>
            <p>
              A reminder is a line sent to you at its time. A scheduled prompt has Alfred do
              something first, in a new chat with all its tools, and sends you the answer.
            </p>
            <p>You can add either one by asking in a chat.</p>
          </>
        }
      >
        What Alfred tells you or does at a set time.
      </PageHeading>

      {push.data?.devices === 0 && (
        <p className="text-muted-foreground mt-4 text-sm">
          No device gets notifications yet, so reminders reach nobody and answers only show in the
          chat list.{" "}
          <Button
            variant="link"
            className="h-auto p-0"
            onClick={() => openSettings("notifications")}
          >
            Turn them on
          </Button>
        </p>
      )}

      <Reminders />

      <Section title="Scheduled prompts">
        {schedules.isPending ? (
          <p className="text-muted-foreground mt-1 text-sm">Loading</p>
        ) : list.length === 0 && !editing ? (
          <p className="text-muted-foreground mt-1 text-sm">
            Nothing yet. A morning brief is a good first one: your calendar, mail that needs you and
            tasks due today.
          </p>
        ) : null}
        <ul className="mt-1">
          {list.map((schedule) =>
            editing?.id === schedule.id ? (
              <li key={schedule.id}>
                <ScheduleForm
                  draft={editing.draft}
                  busy={save.isPending}
                  onCancel={() => setEditing(null)}
                  onSave={(draft) => save.mutate({ id: schedule.id, draft })}
                />
              </li>
            ) : (
              <ScheduleItem
                key={schedule.id}
                schedule={schedule}
                onEdit={() => setEditing({ id: schedule.id, draft: schedule })}
              />
            ),
          )}
        </ul>
        {editing && !editing.id ? (
          <ScheduleForm
            draft={editing.draft}
            busy={save.isPending}
            onCancel={() => setEditing(null)}
            onSave={(draft) => save.mutate({ draft })}
          />
        ) : (
          <Button
            ref={addRef}
            variant="outline"
            className="mt-3"
            onClick={() => setEditing({ draft: blank() })}
          >
            Add a scheduled prompt
          </Button>
        )}
        <p className="text-muted-foreground mt-3 text-xs">
          Times are in {browserTimezone()}. One missed while Alfred was off runs when it's back.
        </p>
      </Section>
    </div>
  );
}

function ScheduleItem({ schedule, onEdit }: { schedule: ScheduleRecord; onEdit: () => void }) {
  const aui = useAui();
  const client = useQueryClient();
  const changed = useSchedulesChanged();
  const openChat = (chatId: string) => {
    showChat();
    void aui
      .threads()
      .reload()
      .then(() => aui.threads().switchToThread(chatId));
  };
  const runNow = useMutation({
    mutationFn: () =>
      api<{ chatId: string }>(`/api/schedules/${schedule.id}/run`, { method: "POST" }),
    onSuccess: ({ chatId }) => {
      void changed();
      // The reply has started; say so before the chat opens, so it waits for it.
      client.setQueryData<string[]>(queryKeys.running, (list = []) => [...list, chatId]);
      openChat(chatId);
    },
    onError: (error) => toast.error(error.message),
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/schedules/${schedule.id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Schedule removed");
      void changed();
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <li className="border-border/70 border-b py-3 last:border-b-0">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-foreground text-sm font-medium">{schedule.name}</p>
          <p className="text-muted-foreground text-xs">
            {describeSchedule(schedule)}
            {schedule.enabled
              ? schedule.nextRunAt && `, next ${nextLine(schedule.nextRunAt)}`
              : ", paused"}
            {schedule.onlyWhenNeeded && ". Notifies you only when something needs you"}
          </p>
          <p className="text-muted-foreground mt-1 line-clamp-2 text-sm">{schedule.prompt}</p>
          {schedule.lastError ? (
            <p className="text-destructive mt-1 text-xs">{schedule.lastError}</p>
          ) : (
            schedule.lastRunAt &&
            schedule.lastChatId && (
              <p className="text-muted-foreground mt-1 text-xs">
                Last ran {timeAgo(schedule.lastRunAt)}
                {schedule.lastQuiet ? ". Nothing needed you, so no notification went." : "."}{" "}
                <Button
                  variant="link"
                  className="h-auto p-0 text-xs"
                  onClick={() => schedule.lastChatId && openChat(schedule.lastChatId)}
                >
                  Open the chat
                </Button>
              </p>
            )
          )}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button
          variant="outline"
          size="sm"
          disabled={runNow.isPending}
          aria-label={`Run ${schedule.name} now`}
          onClick={() => runNow.mutate()}
        >
          {runNow.isPending ? "Starting" : "Run now"}
        </Button>
        <Button variant="ghost" size="sm" aria-label={`Edit ${schedule.name}`} onClick={onEdit}>
          Edit
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Remove ${schedule.name}`}
          disabled={remove.isPending}
          onClick={() => remove.mutate()}
        >
          Remove
        </Button>
      </div>
    </li>
  );
}

function ScheduleForm({
  draft,
  busy,
  onSave,
  onCancel,
}: {
  draft: ScheduleInput;
  busy: boolean;
  onSave: (draft: ScheduleInput) => void;
  onCancel: () => void;
}) {
  const [schedule, setSchedule] = useState(draft);
  const set = (change: Partial<ScheduleInput>) => setSchedule((s) => ({ ...s, ...change }));
  const switchId = useId();
  const quietId = useId();
  const minute = Number(schedule.time.split(":")[1] ?? 0);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(schedule);
      }}
      data-escape-cancels
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        // Escape is easy to press by accident, so a half-written prompt isn't thrown away unasked.
        const changed = JSON.stringify(schedule) !== JSON.stringify(draft);
        if (!changed || window.confirm("Throw away this scheduled prompt?")) onCancel();
      }}
      className="border-border bg-background/30 mt-3 rounded-xl border p-4"
    >
      <div className="space-y-3.5">
        <Field label="Name">
          {(id) => (
            <Input
              id={id}
              required
              autoFocus
              maxLength={80}
              value={schedule.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          )}
        </Field>
        <Field
          label="Prompt"
          hint="Write it as you would in a chat, such as: what's on my calendar today, and which mail needs an answer?"
        >
          {(id) => (
            <Textarea
              id={id}
              required
              rows={4}
              maxLength={4000}
              value={schedule.prompt}
              onChange={(e) => set({ prompt: e.target.value })}
            />
          )}
        </Field>
        <div className="grid gap-3.5 sm:grid-cols-2">
          <Field label="Repeat">
            {(id) => (
              <select
                id={id}
                value={schedule.repeat}
                onChange={(e) => set({ repeat: e.target.value as ScheduleRepeat })}
                className="border-input bg-background/60 h-9 w-full rounded-md border px-2 text-sm"
              >
                {Object.entries(REPEATS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {schedule.repeat === "week" && (
            <Field label="Day">
              {(id) => (
                <select
                  id={id}
                  value={schedule.weekday}
                  onChange={(e) => set({ weekday: Number(e.target.value) })}
                  className="border-input bg-background/60 h-9 w-full rounded-md border px-2 text-sm"
                >
                  {DAYS.map((day, index) => (
                    <option key={day} value={index}>
                      {day}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          {schedule.repeat === "hour" ? (
            <Field label="Minutes past the hour">
              {(id) => (
                <Input
                  id={id}
                  type="number"
                  min={0}
                  max={59}
                  required
                  value={minute}
                  onChange={(e) =>
                    set({
                      time: `00:${String(Math.min(59, Math.max(0, Number(e.target.value)))).padStart(2, "0")}`,
                    })
                  }
                />
              )}
            </Field>
          ) : (
            <Field label="Time">
              {(id) => (
                <Input
                  id={id}
                  type="time"
                  required
                  value={schedule.time}
                  onChange={(e) => set({ time: e.target.value })}
                />
              )}
            </Field>
          )}
        </div>
        <label htmlFor={switchId} className="flex items-center gap-2.5 text-sm">
          <Switch
            id={switchId}
            checked={schedule.enabled}
            onCheckedChange={(on) => set({ enabled: on })}
          />
          Runs on its schedule
        </label>
        <label htmlFor={quietId} className="flex items-center gap-2.5 text-sm">
          <Switch
            id={quietId}
            checked={schedule.onlyWhenNeeded}
            onCheckedChange={(on) => set({ onlyWhenNeeded: on })}
          />
          Only notify me when something needs me
        </label>
      </div>
      <div className="mt-4 flex items-center gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving" : "Save prompt"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
