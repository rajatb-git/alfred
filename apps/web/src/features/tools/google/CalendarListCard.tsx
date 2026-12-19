import type { CalendarListResult } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { CalendarRangeIcon } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { Reveal, staggerItem, ToolRow } from "../web/parts";
import { AccountErrors, AccountTag } from "./parts";

const ROLES: Record<string, string> = {
  owner: "Yours",
  writer: "Can edit",
  reader: "Read only",
  freeBusyReader: "Busy times only",
};

export const CalendarListCard: ToolCallMessagePartComponent<
  { account?: string },
  CalendarListResult
> = ({ result, status }) => {
  const [open, setOpen] = useState(false);

  if (!result) {
    const stopped = status.type === "incomplete";
    return (
      <div className="my-1">
        <ToolRow
          icon={<CalendarRangeIcon />}
          busy={!stopped}
          open={false}
          onToggle={() => {}}
          disabled
        >
          {stopped ? "Stopped listing calendars" : "Listing calendars"}
        </ToolRow>
      </div>
    );
  }
  if (result.error) {
    return (
      <div className="my-1">
        <ToolRow icon={<CalendarRangeIcon />} open={false} onToggle={() => {}} disabled>
          <span className="text-rose">Couldn't list calendars: {result.error}</span>
        </ToolRow>
      </div>
    );
  }
  const calendars = result.calendars;
  return (
    <div className="my-1">
      <ToolRow
        icon={<CalendarRangeIcon />}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        disabled={!calendars.length && !result.errors?.length}
        trailing={
          <span className="tabular-nums">
            {calendars.length === 1 ? "1 calendar" : `${calendars.length} calendars`}
          </span>
        }
      >
        Looked up the calendars
      </ToolRow>
      <Reveal open={open}>
        <ul className="border-border ms-2 mt-1 mb-2 space-y-1 border-s ps-4">
          {calendars.map((calendar, i) => (
            <motion.li
              key={`${calendar.account}:${calendar.id}`}
              {...staggerItem(i)}
              className="flex min-w-0 items-center gap-2.5 text-sm"
            >
              <span
                aria-hidden
                className="size-2.5 shrink-0 rounded-[3px]"
                style={{ background: calendar.color ?? "var(--muted-foreground)" }}
              />
              <span className="text-foreground min-w-0 truncate">{calendar.name}</span>
              <span className="text-muted-foreground shrink-0 text-xs">
                {calendar.primary ? "Main calendar" : (ROLES[calendar.accessRole] ?? "")}
              </span>
              <AccountTag account={calendar.account} className="ms-auto shrink-0 ps-2" />
            </motion.li>
          ))}
          <AccountErrors errors={result.errors} />
        </ul>
      </Reveal>
    </div>
  );
};
