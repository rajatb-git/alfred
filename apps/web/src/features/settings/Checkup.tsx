import type { CheckupReport, CheckupResult, CheckupState, ModelInfo } from "@alfred/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlertIcon, CircleCheckIcon, LoaderIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { modelLabel } from "@/features/models/format";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { browserTimezone } from "@/stores/chat-settings";
import { Field, Section, timeAgo } from "./parts";

const passed = (report: CheckupReport) => report.results.filter(({ isOk }) => isOk).length;

/** The whole report as a file, to share when something should be put right. */
function save(report: CheckupReport) {
  const text = [
    `# Check-up of ${report.modelId}`,
    `${report.startedAt}, ${passed(report)} of ${report.total} right`,
    ...report.results.map(
      ({ ask, want, isOk, got, seconds }) =>
        `## ${isOk ? "Right" : "Wrong"}: ${ask}\n\nWanted: ${want}\nTook ${seconds} s\n\n${got}`,
    ),
  ].join("\n\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  link.download = `check-up ${report.modelId.replace(/[^\w.-]+/g, "-")}.md`;
  link.click();
  URL.revokeObjectURL(link.href);
}

function Wrong({ result }: { result: CheckupResult }) {
  return (
    <li className="border-border/70 flex items-start gap-3 border-b py-2.5 last:border-b-0">
      <CircleAlertIcon aria-hidden className="text-rose mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 text-sm">
        <p className="text-foreground">{result.ask}</p>
        <p className="text-muted-foreground">Should have: {result.want}</p>
        <details className="text-muted-foreground mt-1">
          <summary className="cursor-pointer">What it did</summary>
          <p className="mt-1 text-xs [overflow-wrap:anywhere] whitespace-pre-wrap">{result.got}</p>
        </details>
      </div>
    </li>
  );
}

/** Tries a model on everyday requests, on pretend accounts, and says what it got wrong. */
export function Checkup({
  models,
  defaultModelId,
}: {
  models: ModelInfo[];
  defaultModelId: string | null;
}) {
  const client = useQueryClient();
  const [picked, setPicked] = useState<string | null>(null);
  const { data } = useQuery({
    queryKey: queryKeys.checkup,
    queryFn: () => api<CheckupState>("/api/checkup"),
    refetchInterval: ({ state }) => (state.data?.running ? 3000 : false),
  });
  const keep = (state: CheckupState) => client.setQueryData(queryKeys.checkup, state);
  const modelId = picked ?? defaultModelId ?? models[0]?.id ?? "";
  const start = useMutation({
    mutationFn: () =>
      api<CheckupState>("/api/checkup", jsonBody({ modelId, timezone: browserTimezone() })),
    onSuccess: keep,
  });
  const stop = useMutation({
    mutationFn: () => api<CheckupState>("/api/checkup", { method: "DELETE" }),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.checkup }),
  });
  const running = data?.running;
  const nameOf = (id: string) => {
    const model = models.find((item) => item.id === id);
    return model ? modelLabel(model) : id;
  };
  const report = data?.reports.find((item) => item.modelId === modelId);
  const wrong = report?.results.filter(({ isOk }) => !isOk) ?? [];

  return (
    <Section title="Check-up">
      <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
        Tries a model on about 50 everyday requests and sample emails, and shows what it gets wrong.
        It uses pretend accounts, so nothing of yours is read or changed. It takes a few minutes,
        and replies are slower meanwhile.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <Field label="Model to check">
          {(id) => (
            <select
              id={id}
              value={modelId}
              disabled={Boolean(running)}
              onChange={(e) => setPicked(e.target.value)}
              className="border-input bg-background/60 block h-9 max-w-60 rounded-md border px-2 text-sm"
            >
              {models.map((model) => (
                <option key={model.id} value={model.id}>
                  {modelLabel(model)}
                </option>
              ))}
            </select>
          )}
        </Field>
        {running ? (
          <Button variant="outline" disabled={stop.isPending} onClick={() => stop.mutate()}>
            Stop
          </Button>
        ) : (
          <Button disabled={!modelId || start.isPending} onClick={() => start.mutate()}>
            Run the check-up
          </Button>
        )}
      </div>
      {start.isError && (
        <p role="alert" className="text-rose mt-3 text-sm">
          {start.error.message}
        </p>
      )}
      {running && (
        <p role="status" className="text-muted-foreground mt-3 flex items-center gap-2 text-sm">
          <LoaderIcon className="size-4 animate-spin motion-reduce:animate-none" />
          Checking {nameOf(running.modelId)}: {running.results.length} of {running.total || 40}{" "}
          done, {passed(running)} right. You can leave this page.
        </p>
      )}
      {running && (
        <div aria-hidden className="bg-muted/60 mt-3 h-1.5 max-w-md overflow-hidden rounded-full">
          <div
            className="bg-brass h-full rounded-full transition-[width] duration-700 ease-out"
            style={{ width: `${(running.results.length / (running.total || 40)) * 100}%` }}
          />
        </div>
      )}
      {(data?.reports.length ?? 0) > 1 && (
        <ul className="text-muted-foreground mt-3 text-sm">
          {data!.reports.map((item) => (
            <li key={item.modelId}>
              {nameOf(item.modelId)}: {passed(item)} of {item.total} right
            </li>
          ))}
        </ul>
      )}
      {report && !running && (
        <div className="mt-4">
          <p className="text-foreground flex items-center gap-2 text-sm">
            {!wrong.length && <CircleCheckIcon aria-hidden className="text-verdigris size-4" />}
            {nameOf(report.modelId)} got {passed(report)} of {report.total} right,{" "}
            {timeAgo(report.finishedAt ?? report.startedAt)}.
          </p>
          {report.error && <p className="text-rose mt-1 text-sm">{report.error}</p>}
          {wrong.length > 0 && (
            <ul className="mt-1">
              {wrong.map((result) => (
                <Wrong key={result.ask} result={result} />
              ))}
            </ul>
          )}
          <Button variant="outline" size="sm" className="mt-3" onClick={() => save(report)}>
            Save the results
          </Button>
        </div>
      )}
    </Section>
  );
}
