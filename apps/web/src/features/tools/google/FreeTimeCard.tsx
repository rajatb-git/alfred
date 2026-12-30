import type { FreeSlot, FreeTimeResult } from "@alfred/shared";
import { type ToolCallMessagePartComponent, useAui } from "@assistant-ui/react";
import { CalendarSearchIcon } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { Reveal, ToolRow } from "../web/parts";
import { dayLabel, duration, timeOf } from "./format";
import { AccountErrors } from "./parts";

type Args = { durationMinutes?: number };

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];
const minuteOfDay = (date: Date) => date.getHours() * 60 + date.getMinutes();
const hhmm = (text: string) => {
  const [h = 0, m = 0] = text.split(":").map(Number);
  return h * 60 + m;
};
/** A whole hour over the tracks, kept short as they stand close together: "2 PM". */
const hourOf = (minutes: number) =>
  new Date(2000, 0, 1, 0, minutes).toLocaleTimeString(undefined, { hour: "numeric" });

type Day = { date: Date; slots: { slot: FreeSlot; from: number; to: number }[] };

/** Slots by day, each as minutes after that day's midnight. Overnight slots stop at midnight. */
function byDay(slots: FreeSlot[]): Day[] {
  const days = new Map<number, Day>();
  for (const slot of slots) {
    const start = new Date(slot.startIso);
    const end = new Date(slot.endIso);
    const midnight = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const day = days.get(midnight.getTime()) ?? { date: midnight, slots: [] };
    const sameDay =
      end.getDate() === start.getDate() && end.getTime() - start.getTime() < 86_400_000;
    day.slots.push({ slot, from: minuteOfDay(start), to: sameDay ? minuteOfDay(end) : 24 * 60 });
    days.set(midnight.getTime(), day);
  }
  return [...days.values()].sort((a, b) => a.date.getTime() - b.date.getTime());
}

/** The stretch of the day the tracks show: the working hours, or the hours the slots use. */
function trackSpan(result: FreeTimeResult, days: Day[]): [number, number] {
  if (result.workingHours) {
    const start = hhmm(result.workingHours.start);
    const end = hhmm(result.workingHours.end);
    if (end > start) return [start, end];
  }
  const all = days.flatMap((d) => d.slots);
  if (!all.length) return [9 * 60, 18 * 60];
  const from = Math.floor(Math.min(...all.map((s) => s.from)) / 60) * 60;
  const to = Math.ceil(Math.max(...all.map((s) => s.to)) / 60) * 60;
  return [from, Math.max(to, from + 60)];
}

export const FreeTimeCard: ToolCallMessagePartComponent<Args, FreeTimeResult> = ({
  args,
  result,
  status,
}) => {
  const [open, setOpen] = useState(true);
  const aui = useAui();
  const length = duration(result?.durationMinutes ?? args?.durationMinutes ?? 30);

  if (!result) {
    const stopped = status.type === "incomplete";
    return (
      <div className="my-1">
        <ToolRow
          icon={<CalendarSearchIcon />}
          busy={!stopped}
          open={false}
          onToggle={() => {}}
          disabled
        >
          {stopped ? "Stopped looking for free time" : `Looking for ${length} free`}
        </ToolRow>
      </div>
    );
  }

  if (result.error) {
    return (
      <div className="my-1">
        <ToolRow icon={<CalendarSearchIcon />} open={false} onToggle={() => {}} disabled>
          <span className="text-rose">Couldn't find free time: {result.error}</span>
        </ToolRow>
      </div>
    );
  }

  const days = byDay(result.slots);
  const [from, to] = trackSpan(result, days);
  const width = to - from;
  const place = (minutes: number) => ((Math.min(Math.max(minutes, from), to) - from) / width) * 100;
  const hours = Array.from({ length: Math.floor(width / 60) + 1 }, (_, i) => from + i * 60).filter(
    (m) => m % 60 === 0,
  );
  const ticks = hours.length > 7 ? hours.filter((_, i) => i % 3 === 0) : hours;

  /** A slot becomes the start of a reply, for the owner to finish and send. */
  const pick = (slot: FreeSlot) => {
    const start = new Date(slot.startIso);
    const day = dayLabel(start);
    const when = /^(Today|Tomorrow)$/.test(day) ? day.toLowerCase() : day;
    aui
      .thread()
      .composer()
      .setText(`Book ${when} at ${timeOf(start)}`);
    document.querySelector<HTMLTextAreaElement>(".aui-composer-input")?.focus();
  };

  const found = result.slots.length;
  return (
    <div className="my-1">
      <ToolRow
        icon={<CalendarSearchIcon />}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        disabled={!found && !result.errors?.length}
        trailing={
          <span className="tabular-nums">{found === 1 ? "1 opening" : `${found} openings`}</span>
        }
      >
        {found ? `Found free time for ${length}` : `No free time for ${length}`}
      </ToolRow>
      <Reveal open={open}>
        <div className="border-border ms-2 mt-1 mb-2 border-s ps-4">
          {days.length > 0 && (
            <div className="grid grid-cols-[minmax(4.5rem,auto)_1fr] items-center gap-x-3 gap-y-2.5">
              <span />
              <div aria-hidden className="text-muted-foreground relative -mb-1.5 h-3 text-[10px]">
                {ticks.map((m) => (
                  <span
                    key={m}
                    className="absolute -translate-x-1/2 whitespace-nowrap tabular-nums first:translate-x-0 last:-translate-x-full"
                    style={{ left: `${place(m)}%` }}
                  >
                    {hourOf(m)}
                  </span>
                ))}
              </div>
              {days.map((day, row) => (
                <div key={day.date.getTime()} className="contents">
                  <span className="text-muted-foreground text-xs">{dayLabel(day.date)}</span>
                  <div className="min-w-0">
                    <div className="bg-muted/50 relative h-6 overflow-hidden rounded-md">
                      {day.slots.map(({ slot, from: a, to: b }, i) => (
                        <motion.button
                          key={slot.startIso}
                          type="button"
                          onClick={() => pick(slot)}
                          aria-label={`${dayLabel(day.date)}, free ${timeOf(new Date(slot.startIso))} to ${timeOf(new Date(slot.endIso))}. Book it.`}
                          title={`${timeOf(new Date(slot.startIso))} to ${timeOf(new Date(slot.endIso))}`}
                          initial={{ scaleX: 0, opacity: 0 }}
                          animate={{ scaleX: 1, opacity: 1 }}
                          transition={{
                            delay: row * 0.06 + i * 0.03,
                            duration: 0.4,
                            ease: EASE_OUT,
                          }}
                          className="bg-verdigris/30 border-verdigris/70 hover:bg-verdigris/55 focus-visible:ring-ring absolute inset-y-0.5 origin-left rounded-[4px] border transition-colors outline-none focus-visible:ring-2"
                          style={{
                            left: `${place(a)}%`,
                            width: `max(${place(b) - place(a)}%, 4px)`,
                          }}
                        />
                      ))}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {day.slots.map(({ slot }) => (
                        <button
                          key={slot.startIso}
                          type="button"
                          onClick={() => pick(slot)}
                          className="text-foreground/85 hover:border-verdigris hover:text-foreground border-border rounded-md border px-1.5 text-xs tabular-nums transition-colors"
                        >
                          {timeOf(new Date(slot.startIso))}
                          <span className="text-muted-foreground">
                            {" "}
                            to {timeOf(new Date(slot.endIso))}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="text-muted-foreground mt-2 text-xs">
            {found
              ? "Pick a time to start a booking."
              : result.workingHours
                ? "Nothing in working hours. Ask Alfred to look at evenings or another week."
                : "Nothing free in that range."}
          </p>
          <AccountErrors errors={result.errors} />
        </div>
      </Reveal>
    </div>
  );
};
