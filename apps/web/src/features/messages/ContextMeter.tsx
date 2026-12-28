import type { AlfredMessageMetadata } from "@alfred/shared";
import { useAuiState } from "@assistant-ui/react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { contextUse } from "./meta";

const R = 6;
/** The share of the context window at which the meter appears. */
const SHOW_FROM = 0.25;
const CIRCUMFERENCE = 2 * Math.PI * R;

/** A small ring in the composer: how much of the model's context this chat already fills. */
export function ContextMeter() {
  const meta = useAuiState(
    (s) => s.thread.messages.findLast((m) => m.role === "assistant")?.metadata.custom,
  ) as AlfredMessageMetadata | undefined;
  const use = contextUse(meta);
  // A nearly empty ring reads as a spinner, and there's nothing to act on yet.
  if (!use || use.ratio < SHOW_FROM) return null;
  const tone =
    use.level === "full"
      ? "text-rose"
      : use.level === "filling"
        ? "text-brass"
        : "text-muted-foreground";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={use.sentence}
          className={cn(
            "focus-visible:ring-ring/50 flex size-7 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-1",
            tone,
          )}
        >
          <svg viewBox="0 0 16 16" className="size-4 -rotate-90" aria-hidden>
            <circle
              cx="8"
              cy="8"
              r={R}
              fill="none"
              stroke="currentColor"
              strokeOpacity={0.25}
              strokeWidth="2"
            />
            <circle
              cx="8"
              cy="8"
              r={R}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={CIRCUMFERENCE * (1 - use.ratio)}
              className="transition-[stroke-dashoffset] duration-500 motion-reduce:transition-none"
            />
          </svg>
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-64 text-pretty">
        {use.sentence}
      </TooltipContent>
    </Tooltip>
  );
}
