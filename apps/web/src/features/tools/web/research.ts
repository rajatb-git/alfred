import type { DeepResearchToolResult, ResearchProgress } from "@alfred/shared";

export type StepState = "pending" | "active" | "done" | "failed";
export type StepKey = "plan" | "search" | "read" | "write";
export type ResearchStep = { key: StepKey; label: string; state: StepState };

const ORDER: StepKey[] = ["plan", "search", "read", "write"];
const STAGE_STEP: Record<ResearchProgress["stage"], number> = {
  planning: 0,
  searching: 1,
  reading: 2,
  writing: 3,
  done: 3,
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Where a deep_research call has got to, as four steps. Alfred writes the answer itself, after the
 * tool returns, so the last step stays open until the message finishes.
 */
export function researchSteps(input: {
  progress?: ResearchProgress;
  result?: DeepResearchToolResult;
  messageRunning: boolean;
  stopped: boolean;
}): ResearchStep[] {
  const { progress, result, messageRunning, stopped } = input;
  const failed = Boolean(result?.error) || (stopped && !result);
  let current: number;
  if (result && !result.error) current = messageRunning ? 3 : 4;
  else current = progress ? STAGE_STEP[progress.stage] : 0;
  if (progress?.stage === "done" && !result) current = 3;

  const queries = result?.queries ?? progress?.queries ?? [];
  const readCount = result?.sources.length ?? progress?.sources?.length ?? 0;
  const searching = progress?.stage === "searching" ? progress : undefined;
  const reading = progress?.stage === "reading" ? progress : undefined;

  const labels: Record<StepKey, Record<"pending" | "active" | "done", string>> = {
    plan: {
      pending: "Plan the searches",
      active: "Planning the searches",
      done: queries.length ? `Planned ${plural(queries.length, "search", "searches")}` : "Planned",
    },
    search: {
      pending: "Search the web",
      active:
        searching?.total !== undefined
          ? `Searching, ${searching.done ?? 0} of ${searching.total} done`
          : "Searching the web",
      done: "Searched the web",
    },
    read: {
      pending: "Read the best pages",
      active: reading?.current
        ? reading.message
        : reading?.total
          ? `Reading, ${reading.done ?? 0} of ${reading.total} read`
          : "Reading the best pages",
      done: `Read ${plural(readCount, "source", "sources")}`,
    },
    write: { pending: "Write it up", active: "Writing it up", done: "Wrote it up" },
  };

  return ORDER.map((key, i) => {
    let state: StepState = i < current ? "done" : i === current ? "active" : "pending";
    if (failed && i === Math.min(current, 3)) state = "failed";
    const label =
      state === "failed"
        ? result?.error
          ? `Stopped: ${result.error}`
          : "Stopped"
        : labels[key][state as "pending" | "active" | "done"];
    return { key, label, state };
  });
}
