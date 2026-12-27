import type { ManualRecord, UpkeepRecord, UpkeepSuggestion, UpkeepUnit } from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, LoaderIcon, XIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { everyWords } from "@/features/tools/manuals/ManualCards";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { browserTimezone } from "@/stores/chat-settings";
import { Field, shortDate } from "./parts";

const dayWords = (day: string) => shortDate(`${day}T12:00:00`);
const overdue = (due: string) => new Date(`${due}T23:59:59`) < new Date();

type NewTask = Pick<UpkeepRecord, "task" | "every" | "unit" | "lastDone">;

/** A product's dates and its upkeep: what's due, what the manual asks for, and tasks to add. */
export function ProductDetails({ manual }: { manual: ManualRecord }) {
  const client = useQueryClient();
  const onSuccess = () => void client.invalidateQueries({ queryKey: queryKeys.manuals });
  const onError = (error: Error) => toast.error(error.message);
  const dates = useMutation({
    mutationFn: (input: { boughtOn?: string | null; warrantyUntil?: string | null }) =>
      api(`/api/manuals/${manual.id}`, jsonBody(input, "PATCH")),
    onSuccess,
    onError,
  });
  const add = useMutation({
    mutationFn: (task: NewTask) =>
      api(`/api/manuals/${manual.id}/upkeep`, jsonBody({ ...task, timezone: browserTimezone() })),
    onSuccess,
    onError,
  });
  const done = useMutation({
    mutationFn: (id: string) => api<UpkeepRecord>(`/api/upkeep/${id}/done`, { method: "POST" }),
    onSuccess: (task) => {
      toast.success(`${task.task}: next due ${dayWords(task.due)}`);
      onSuccess();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/upkeep/${id}`, { method: "DELETE" }),
    onSuccess,
    onError,
  });
  const suggest = useMutation({
    mutationFn: () => api<UpkeepSuggestion[]>(`/api/manuals/${manual.id}/suggestions`),
    onError,
  });
  const [task, setTask] = useState("");
  const [every, setEvery] = useState("3");
  const [unit, setUnit] = useState<UpkeepUnit>("month");
  const [lastDone, setLastDone] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    add.mutate(
      { task, every: Number(every), unit, lastDone: lastDone || undefined },
      {
        onSuccess: () => {
          setTask("");
          setLastDone("");
        },
      },
    );
  };
  const has = new Set(manual.upkeep.map((item) => item.task.toLowerCase()));
  const suggested = suggest.data?.filter((item) => !has.has(item.task.toLowerCase()));

  return (
    <div className="bg-background/30 border-border mt-3 rounded-xl border p-4 text-sm">
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label="Bought on">
          {(id) => (
            <Input
              id={id}
              type="date"
              defaultValue={manual.boughtOn}
              onBlur={(e) => {
                const boughtOn = e.target.value || null;
                if (boughtOn !== (manual.boughtOn ?? null)) dates.mutate({ boughtOn });
              }}
            />
          )}
        </Field>
        <Field label="Warranty until">
          {(id) => (
            <Input
              id={id}
              type="date"
              defaultValue={manual.warrantyUntil}
              onBlur={(e) => {
                const warrantyUntil = e.target.value || null;
                if (warrantyUntil !== (manual.warrantyUntil ?? null)) {
                  dates.mutate({ warrantyUntil });
                }
              }}
            />
          )}
        </Field>
      </div>

      <h4 className="text-foreground mt-5 font-medium">Upkeep</h4>
      <p className="text-muted-foreground mt-0.5">
        Alfred notifies you at 9 in the morning when something is due, and each week until it's
        done.
      </p>
      <ul className="mt-2">
        {manual.upkeep.map((item) => (
          <li key={item.id} className="border-border/70 flex items-center gap-2 border-b py-2">
            <div className="min-w-0 flex-1">
              <p className="text-foreground">
                {item.task}, {everyWords(item)}
              </p>
              <p className={cn("text-muted-foreground", overdue(item.due) && "text-rose")}>
                {overdue(item.due) ? "Was due" : "Due"} {dayWords(item.due)}
                {item.lastDone && `, last done ${dayWords(item.lastDone)}`}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={done.isPending}
              aria-label={`Done: ${item.task}`}
              onClick={() => done.mutate(item.id)}
            >
              <CheckIcon />
              Done
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground size-8 pointer-coarse:size-10"
              aria-label={`Remove “${item.task}”`}
              onClick={() => remove.mutate(item.id)}
            >
              <XIcon />
            </Button>
          </li>
        ))}
      </ul>

      {manual.uploadId && (
        <Button
          variant="outline"
          size="sm"
          className="mt-3"
          disabled={suggest.isPending}
          onClick={() => suggest.mutate()}
        >
          {suggest.isPending && <LoaderIcon className="animate-spin motion-reduce:animate-none" />}
          {suggest.isPending ? "Reading the manual" : "See what the manual asks for"}
        </Button>
      )}
      {suggested && (
        <ul className="mt-2">
          {suggested.length === 0 && (
            <li className="text-muted-foreground">
              Nothing more in the manual comes round at set times.
            </li>
          )}
          {suggested.map((item) => (
            <li key={item.task} className="flex items-center gap-2 py-1">
              <span className="min-w-0 flex-1">
                {item.task}, {everyWords(item)}
                {item.page && <span className="text-muted-foreground"> (page {item.page})</span>}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => add.mutate({ task: item.task, every: item.every, unit: item.unit })}
              >
                Add
                <span className="sr-only"> {item.task}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={submit} className="mt-4 grid items-end gap-3 sm:grid-cols-2">
        <Field label="Something else to do">
          {(id) => (
            <Input
              id={id}
              required
              minLength={3}
              maxLength={80}
              value={task}
              onChange={(e) => setTask(e.target.value)}
              placeholder="Change the filter"
            />
          )}
        </Field>
        <Field label="Every">
          {(id) => (
            <div className="flex gap-2">
              <Input
                id={id}
                type="number"
                required
                min={1}
                max={100}
                value={every}
                onChange={(e) => setEvery(e.target.value)}
                className="w-20"
              />
              <select
                aria-label="Days, weeks, months or years"
                value={unit}
                onChange={(e) => setUnit(e.target.value as UpkeepUnit)}
                className="border-input bg-background/60 h-9 flex-1 rounded-md border px-2"
              >
                {(["day", "week", "month", "year"] as const).map((value) => (
                  <option key={value} value={value}>
                    {value}s
                  </option>
                ))}
              </select>
            </div>
          )}
        </Field>
        <Field label="Last done (optional)">
          {(id) => (
            <Input
              id={id}
              type="date"
              value={lastDone}
              onChange={(e) => setLastDone(e.target.value)}
            />
          )}
        </Field>
        <Button type="submit" variant="outline" className="w-fit" disabled={add.isPending}>
          Add upkeep
        </Button>
      </form>
    </div>
  );
}
