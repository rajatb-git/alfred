import type { KeepChangeResult, KeepNotesResult, KeepNoteView } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { CheckSquareIcon, SquareIcon, StickyNoteIcon } from "lucide-react";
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

/** A note's text, or its checklist, a few lines at most. */
function NoteBody({ note }: { note: Pick<KeepNoteView, "text" | "items"> }) {
  if (note.items?.length) {
    return (
      <ul className="mt-1 space-y-0.5">
        {note.items.slice(0, 6).map((item, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: checklist lines have no id and never move.
          <li key={i} className="flex items-center gap-2 text-sm">
            {item.checked ? (
              <CheckSquareIcon aria-label="Ticked" className="text-verdigris size-3.5 shrink-0" />
            ) : (
              <SquareIcon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
            )}
            <span className={cn(item.checked && "text-muted-foreground line-through")}>
              {item.text}
            </span>
          </li>
        ))}
        {note.items.length > 6 && (
          <li className="text-muted-foreground text-xs">and {note.items.length - 6} more</li>
        )}
      </ul>
    );
  }
  if (!note.text) return null;
  return (
    <p className="text-muted-foreground mt-0.5 line-clamp-3 text-sm whitespace-pre-line">
      {note.text}
    </p>
  );
}

export const KeepNotesCard: ToolCallMessagePartComponent<{ search?: string }, KeepNotesResult> = ({
  result,
  status,
}) => {
  const [open, setOpen] = useState(false);
  if (!result) {
    const stopped = status.type === "incomplete";
    return (
      <div className="my-1">
        <ToolRow
          icon={<StickyNoteIcon />}
          busy={!stopped}
          open={false}
          onToggle={() => {}}
          disabled
        >
          {stopped ? "Stopped looking in Keep" : "Looking in Keep"}
        </ToolRow>
      </div>
    );
  }
  if (result.error) {
    return (
      <div className="my-1">
        <ToolRow icon={<StickyNoteIcon />} open={false} onToggle={() => {}} disabled>
          <span className="text-rose">Couldn't open Keep: {result.error}</span>
        </ToolRow>
      </div>
    );
  }
  const count = result.notes.length;
  return (
    <div className="my-1">
      <ToolRow
        icon={<StickyNoteIcon />}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        disabled={!count && !result.errors?.length}
        trailing={<span className="tabular-nums">{count === 1 ? "1 note" : `${count} notes`}</span>}
      >
        Looked in Keep
      </ToolRow>
      <Reveal open={open}>
        <ul className="border-border ms-2 mt-1 mb-2 space-y-3 border-s ps-4">
          {result.notes.map((note, i) => (
            <motion.li key={note.id} {...staggerItem(i)} className="min-w-0">
              <p className="flex min-w-0 items-center gap-2 text-sm">
                <span className="text-foreground truncate font-medium">{note.title}</span>
                <AccountTag account={note.account} className="ms-auto shrink-0 ps-2" />
              </p>
              <NoteBody note={note} />
            </motion.li>
          ))}
          <AccountErrors errors={result.errors} />
        </ul>
      </Reveal>
    </div>
  );
};

type CreateArgs = { title?: string; text?: string; items?: string[]; account?: string };

/** A new note, shown as it went into Keep. */
export const KeepCreateCard: ToolCallMessagePartComponent<CreateArgs, KeepChangeResult> = ({
  args = {},
  result,
  status,
}) => {
  if (!result || result.error) {
    return (
      <div className="my-1">
        <ToolRow
          icon={<StickyNoteIcon />}
          busy={!result && status.type === "running"}
          open={false}
          onToggle={() => {}}
          disabled
        >
          {result?.error ? (
            <span className="text-rose">Couldn't make the note: {result.error}</span>
          ) : (
            <>Making a note {args.title && <Quoted>{args.title}</Quoted>}</>
          )}
        </ToolRow>
      </div>
    );
  }
  const note = result.note;
  return (
    <motion.section
      aria-label="New Keep note"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass-strong border-glass-border my-2 max-w-sm rounded-2xl border px-4 py-3"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <StickyNoteIcon className="text-brass size-3.5" />
        Made in Keep
        <AccountTag account={result.account} className="ms-auto" />
      </p>
      <p className="text-foreground mt-1.5 font-medium">{note?.title ?? args.title}</p>
      <NoteBody
        note={
          note ?? {
            text: args.text,
            items: args.items?.map((text) => ({ text, checked: false })),
          }
        }
      />
    </motion.section>
  );
};

export const KeepDeleteCard: ToolCallMessagePartComponent<
  { title?: string; account?: string },
  KeepChangeResult
> = (props) => {
  const { args = {}, result } = props;
  const state = stateOf(props, result);
  return (
    <ActionCard
      label="Delete note"
      icon={<StickyNoteIcon />}
      state={state}
      heading={
        <>
          Delete Keep note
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
        {args.title ?? "This note"}
      </p>
      {state === "pending" && (
        <p className="text-muted-foreground mt-2 text-xs">Keep deletes it for good.</p>
      )}
      {state === "skipped" && <Skipped />}
      {state === "failed" && <Failed>Not deleted: {result?.error}</Failed>}
      {state === "done" && <Done>Deleted</Done>}
      {state !== "skipped" && state !== "failed" && state !== "done" && (
        <ApprovalBar
          props={props}
          approve="Delete note"
          decline="Keep it"
          working="Deleting"
          declined="Kept"
          danger
        />
      )}
    </ActionCard>
  );
};
