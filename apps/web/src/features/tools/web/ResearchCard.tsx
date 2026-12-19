import { DATA_PART, type DeepResearchToolResult, type ResearchProgress } from "@alfred/shared";
import { type ToolCallMessagePartComponent, useAuiState } from "@assistant-ui/react";
import { CheckIcon, ChevronDownIcon, XIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { LampOrb } from "@/components/alfred/LampOrb";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { IconStack, Reveal, SiteIcon, staggerItem } from "./parts";
import { type ResearchStep, researchSteps, type StepState } from "./research";
import { SourcesSheet } from "./SourcesSheet";
import { hostOf } from "./sources";

type Args = { question?: string; depth?: 1 | 2 | 3 };

/** The progress the tool streams as a data part with the same id as its call. */
function useResearchProgress(toolCallId: string): ResearchProgress | undefined {
  return useAuiState((s) => {
    for (const part of s.message.content) {
      if (
        part.type === "data" &&
        part.name === DATA_PART.researchProgress &&
        part.id === toolCallId
      ) {
        return part.data as ResearchProgress;
      }
    }
    return undefined;
  });
}

function StepMark({ state }: { state: StepState }) {
  if (state === "done") {
    return (
      <span className="bg-verdigris/15 text-verdigris flex size-4 items-center justify-center rounded-full">
        <CheckIcon className="size-2.5" strokeWidth={3} />
      </span>
    );
  }
  if (state === "failed") {
    return (
      <span className="bg-rose/15 text-rose flex size-4 items-center justify-center rounded-full">
        <XIcon className="size-2.5" strokeWidth={3} />
      </span>
    );
  }
  if (state === "active") {
    return (
      <span className="flex size-4 items-center justify-center">
        <span className="research-beacon bg-brass size-2 rounded-full" />
      </span>
    );
  }
  return (
    <span className="flex size-4 items-center justify-center">
      <span className="border-muted-foreground/40 size-2 rounded-full border" />
    </span>
  );
}

function Step({
  step,
  last,
  children,
}: {
  step: ResearchStep;
  last: boolean;
  children?: React.ReactNode;
}) {
  return (
    <li className="relative flex gap-3">
      {!last && (
        <span
          aria-hidden
          className={cn(
            "absolute start-[7.5px] top-5 bottom-0 w-px transition-colors duration-500",
            step.state === "done" ? "bg-verdigris/35" : "bg-border",
          )}
        />
      )}
      <span className="relative z-10 pt-0.5">
        <StepMark state={step.state} />
      </span>
      <div className={cn("min-w-0 flex-1", !last && "pb-3.5")}>
        <p
          className={cn(
            "text-sm leading-5 transition-colors",
            step.state === "pending" && "text-muted-foreground/60",
            step.state === "active" && "text-foreground",
            step.state === "done" && "text-muted-foreground",
            step.state === "failed" && "text-rose",
          )}
        >
          {step.label}
        </p>
        {children}
      </div>
    </li>
  );
}

export const ResearchCard: ToolCallMessagePartComponent<Args, DeepResearchToolResult> = ({
  args,
  result,
  status,
  toolCallId,
}) => {
  const progress = useResearchProgress(toolCallId);
  const messageRunning = useAuiState((s) => s.message.status?.type === "running");
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const stopped = status.type === "incomplete";
  const steps = researchSteps({ progress, result, messageRunning, stopped });
  const finished = steps.every((s) => s.state === "done");
  const failed = steps.some((s) => s.state === "failed");
  const working = !finished && !failed;
  const open = expanded ?? working;

  const asked = result?.question ?? args?.question ?? "";
  const question = asked.charAt(0).toUpperCase() + asked.slice(1);
  const queries = result?.queries ?? progress?.queries ?? [];
  const sources = result?.sources.length
    ? result.sources.map(({ url, title }) => ({ url, title }))
    : (progress?.sources ?? []);
  const reading = progress?.stage === "reading" ? progress : undefined;

  return (
    <section
      aria-label="Research"
      aria-busy={working}
      className="glass my-3 rounded-xl px-4 py-3.5 shadow-[0_10px_30px_-18px_rgb(0_0_0/0.5)]"
    >
      <header className="flex items-start gap-3">
        <LampOrb state={working ? "thinking" : "idle"} size={22} className="mt-0.5 shrink-0" />
        <h3 className="font-display text-foreground min-w-0 flex-1 text-[1.2rem] leading-snug font-medium">
          {question || "Researching"}
        </h3>
        <button
          type="button"
          onClick={() => setExpanded(!open)}
          aria-expanded={open}
          aria-label={open ? "Hide the steps" : "Show the steps"}
          className="text-muted-foreground hover:text-foreground hover:bg-accent -me-1 rounded-md p-1 transition-colors"
        >
          <ChevronDownIcon
            className={cn(
              "size-4 transition-transform duration-200 motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        </button>
      </header>

      <Reveal open={open}>
        <ol className="mt-3.5 ps-0.5" aria-label="Steps">
          {steps.map((step, i) => (
            <Step key={step.key} step={step} last={i === steps.length - 1}>
              {step.key === "plan" && queries.length > 0 && step.state !== "active" && (
                <ul className="mt-1.5 flex flex-wrap gap-1.5">
                  {queries.map((query, qi) => (
                    <motion.li
                      key={query}
                      {...staggerItem(qi)}
                      className="bg-secondary text-secondary-foreground max-w-full truncate rounded-full px-2.5 py-0.5 text-xs"
                    >
                      {query}
                    </motion.li>
                  ))}
                </ul>
              )}
              {step.key === "read" && step.state === "active" && reading?.total ? (
                <div
                  className="bg-muted mt-2 h-1 w-full max-w-56 overflow-hidden rounded-full"
                  role="progressbar"
                  aria-label="Pages read"
                  aria-valuemin={0}
                  aria-valuemax={reading.total}
                  aria-valuenow={reading.done ?? 0}
                >
                  <motion.div
                    className="bg-brass h-full rounded-full"
                    initial={false}
                    animate={{ width: `${((reading.done ?? 0) / reading.total) * 100}%` }}
                    transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                  />
                </div>
              ) : null}
              {step.key === "read" && sources.length > 0 && step.state !== "pending" && (
                <ul className="mt-2 space-y-1">
                  <AnimatePresence initial={false}>
                    {sources.map((source, si) => (
                      <motion.li
                        key={source.url}
                        {...staggerItem(step.state === "active" ? 0 : si)}
                        className="flex min-w-0 items-center gap-2 text-[13px]"
                      >
                        <SiteIcon url={source.url} className="size-3.5" />
                        <span className="text-foreground/85 min-w-0 truncate">{source.title}</span>
                        <span className="text-muted-foreground shrink-0 text-xs">
                          {hostOf(source.url)}
                        </span>
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              )}
            </Step>
          ))}
        </ol>
      </Reveal>

      {result && !result.error && result.sources.length > 0 && (
        <footer className="border-border mt-3 flex items-center gap-3 border-t pt-3">
          <IconStack urls={result.sources.map((s) => s.url)} />
          <span className="text-muted-foreground min-w-0 flex-1 truncate text-sm">
            {result.sources.length === 1 ? "1 source" : `${result.sources.length} sources`}
            {queries.length
              ? ` from ${queries.length === 1 ? "1 search" : `${queries.length} searches`}`
              : ""}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSheetOpen(true)}
            className="text-brass"
          >
            View sources
          </Button>
          <SourcesSheet open={sheetOpen} onOpenChange={setSheetOpen} result={result} />
        </footer>
      )}
    </section>
  );
};
