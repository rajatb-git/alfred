import type { TaskChangeResult, TasksResult, TaskView } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { CheckCircle2Icon, CircleIcon, ListChecksIcon, ListXIcon } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Quoted, Reveal, staggerItem, ToolRow } from "../web/parts";
import {
  AccountErrors,
  AccountTag,
  ActionCard,
  ApprovalBar,
  Done,
  Failed,
  Skipped,
  stateOf,
} from "./parts";

/** How many days from today a due day is: 0 today, 1 tomorrow, -1 yesterday. */
function daysFromToday(due: string, now = new Date()): number {
  const [year, month, day] = due.split("-").map(Number) as [number, number, number];
  const dueDay = new Date(year, month - 1, day);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((dueDay.getTime() - today.getTime()) / 86_400_000);
}

/** "today", "tomorrow", "yesterday", else "21 Dec". */
export function dueLabel(due: string, now = new Date()): string {
  const days = daysFromToday(due, now);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  const [year, month, day] = due.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
}

function TaskLine({ task, index }: { task: TaskView; index: number }) {
  const late = !task.done && task.due !== undefined && daysFromToday(task.due) < 0;
  return (
    <motion.li {...staggerItem(index)} className="flex min-w-0 items-center gap-2.5 text-sm">
      {task.done ? (
        <CheckCircle2Icon aria-label="Done" className="text-verdigris size-3.5 shrink-0" />
      ) : (
        <CircleIcon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
      )}
      <span
        className={cn(
          "min-w-0 truncate",
          task.done ? "text-muted-foreground line-through" : "text-foreground",
        )}
      >
        {task.title}
      </span>
      {task.due && (
        <span className={cn("shrink-0 text-xs", late ? "text-rose" : "text-muted-foreground")}>
          {late ? `was due ${dueLabel(task.due)}` : `due ${dueLabel(task.due)}`}
        </span>
      )}
      <AccountTag account={task.account} className="ms-auto shrink-0 ps-2" />
    </motion.li>
  );
}

export const TaskListCard: ToolCallMessagePartComponent<{ account?: string }, TasksResult> = ({
  result,
  status,
}) => {
  const [open, setOpen] = useState(false);
  if (!result) {
    const stopped = status.type === "incomplete";
    return (
      <div className="my-1">
        <ToolRow
          icon={<ListChecksIcon />}
          busy={!stopped}
          open={false}
          onToggle={() => {}}
          disabled
        >
          {stopped ? "Stopped looking at your to-dos" : "Looking at your to-dos"}
        </ToolRow>
      </div>
    );
  }
  if (result.error) {
    return (
      <div className="my-1">
        <ToolRow icon={<ListChecksIcon />} open={false} onToggle={() => {}} disabled>
          <span className="text-rose">Couldn't look at your to-dos: {result.error}</span>
        </ToolRow>
      </div>
    );
  }
  const toDo = result.tasks.filter((t) => !t.done).length;
  return (
    <div className="my-1">
      <ToolRow
        icon={<ListChecksIcon />}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        disabled={!result.tasks.length && !result.errors?.length}
        trailing={<span className="tabular-nums">{toDo === 1 ? "1 to do" : `${toDo} to do`}</span>}
      >
        Looked at your to-dos
      </ToolRow>
      <Reveal open={open}>
        <ul className="border-border ms-2 mt-1 mb-2 space-y-1 border-s ps-4">
          {result.tasks.map((task, i) => (
            <TaskLine key={`${task.account}:${task.id}`} task={task} index={i} />
          ))}
          <AccountErrors errors={result.errors} />
        </ul>
      </Reveal>
    </div>
  );
};

type ChangeArgs = { title?: string; done?: boolean };

/** Adding or changing a to-do: one line saying what happened. */
export const TaskChangeCard: ToolCallMessagePartComponent<ChangeArgs, TaskChangeResult> = ({
  args,
  result,
  status,
  toolName,
}) => {
  const adding = toolName === "tasks_add";
  const title = result?.task?.title ?? args?.title;
  let line = adding ? "Adding a to-do" : "Changing a to-do";
  if (result?.error) line = adding ? "Couldn't add the to-do" : "Couldn't change the to-do";
  else if (result?.task && adding) line = `Added to ${result.task.listTitle}`;
  else if (result?.task?.done && args?.done) line = "Ticked off";
  else if (result?.task && args?.done === false) line = "Opened again";
  else if (result?.task) line = "Changed";
  else if (status.type === "incomplete") line = "Stopped";

  return (
    <div className="my-1">
      <ToolRow
        icon={<ListChecksIcon />}
        busy={!result && status.type === "running"}
        open={false}
        onToggle={() => {}}
        disabled
        trailing={result?.task?.due ? <span>due {dueLabel(result.task.due)}</span> : undefined}
      >
        <span className={cn(result?.error && "text-rose")}>
          {line}
          {title && !result?.error && (
            <>
              {" "}
              <Quoted>{title}</Quoted>
            </>
          )}
          {result?.error && `: ${result.error}`}
        </span>
      </ToolRow>
    </div>
  );
};

export const TaskDeleteCard: ToolCallMessagePartComponent<
  { title?: string; account?: string },
  TaskChangeResult
> = (props) => {
  const { args = {}, result } = props;
  const state = stateOf(props, result);
  return (
    <ActionCard
      label="Delete to-do"
      icon={<ListXIcon />}
      state={state}
      heading={
        <>
          Delete to-do
          <AccountTag account={result?.account ?? args.account} className="ms-auto" />
        </>
      }
    >
      <p
        className={cn(
          "text-foreground mt-2 font-medium",
          state === "done" && "text-muted-foreground line-through",
        )}
      >
        {args.title ?? "This to-do"}
      </p>
      {state === "skipped" && <Skipped />}
      {state === "failed" && <Failed>Not deleted: {result?.error}</Failed>}
      {state === "done" && <Done>Deleted</Done>}
      {state !== "skipped" && state !== "failed" && state !== "done" && (
        <ApprovalBar
          props={props}
          approve="Delete to-do"
          decline="Keep it"
          working="Deleting"
          declined="Kept"
          danger
        />
      )}
    </ActionCard>
  );
};
