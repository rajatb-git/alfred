import type { HistoryImport } from "@alfred/shared";
import type { ToolCallMessagePartProps } from "@assistant-ui/react";
import { useQuery } from "@tanstack/react-query";
import { FileSpreadsheetIcon } from "lucide-react";
import {
  ActionCard,
  ApprovalBar,
  Done,
  Failed,
  Skipped,
  stateOf,
} from "@/features/tools/google/parts";
import { Line, Problem, Waiting } from "@/features/tools/web/parts";
import { api, jsonBody } from "@/lib/api";
import { cn } from "@/lib/utils";

type Result = { account?: string; imported?: number; note?: string; error?: string };

const STATUS: Record<HistoryImport["rows"][number]["status"], string> = {
  in: "Goes in",
  there: "Already there",
  out: "Left out",
  problem: "Can't go in",
};
const dollars = (amount: number) =>
  amount.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** A brokerage's file on its way into Portfolio Dashboard: what every row would do, to approve once. */
export function ImportFileCard({
  props,
  serverId,
  serverName,
}: {
  props: ToolCallMessagePartProps<Record<string, unknown>, unknown>;
  serverId: string;
  serverName: string;
}) {
  const result = props.result as Result | undefined;
  const state = stateOf(props, result);
  const plan = useQuery({
    queryKey: ["import-plan", props.toolCallId],
    queryFn: () =>
      api<HistoryImport>(`/api/mcp/servers/${serverId}/import-plan`, jsonBody(props.args)),
    enabled: state === "pending",
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const icon = <FileSpreadsheetIcon />;
  if (!props.approval) {
    if (!result) {
      return (
        <Waiting icon={icon} status={props.status}>
          Reading the file
        </Waiting>
      );
    }
    if (result.error) {
      return <Problem icon={icon}>{result.error.replace("NOTHING WAS IMPORTED. ", "")}</Problem>;
    }
    return <Line icon={icon}>{result.note}</Line>;
  }

  const data = plan.data;
  const count = (status: string) => data?.rows.filter((row) => row.status === status).length ?? 0;
  const label = data ? `Import ${count("in")} transactions into ${data.account}` : "Import a file";
  return (
    <ActionCard
      label={label}
      icon={icon}
      state={state}
      heading={
        <>
          {serverName}
          <span className="ms-auto truncate ps-3">{data?.file}</span>
        </>
      }
    >
      <p className="font-display text-foreground mt-2 text-[1.35rem] leading-snug font-medium">
        {label}
      </p>
      {plan.isLoading && (
        <p className="text-muted-foreground mt-2 text-sm">Checking every row with the dashboard.</p>
      )}
      {plan.isError && (
        <p className="text-rose mt-2 text-sm">Couldn't show the rows: {plan.error.message}</p>
      )}
      {data && state === "pending" && (
        <>
          <p className="text-muted-foreground mt-1 text-sm">
            {data.builds
              ? "The account is empty, or you asked for it, so its positions are worked out from these trades."
              : `The account has ${data.positionsBefore === 1 ? "1 position" : `${data.positionsBefore} positions`} already. They stay as they are, and only the history is added. To work out positions from these trades instead, tell Alfred below.`}{" "}
            Cash isn't changed.
          </p>
          <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {(["in", "there", "out", "problem"] as const)
              .filter((status) => count(status))
              .map((status) => (
                <div key={status}>
                  <dt className="text-muted-foreground text-xs">{STATUS[status]}</dt>
                  <dd className={cn("text-foreground", status === "problem" && "text-rose")}>
                    {count(status)}
                  </dd>
                </div>
              ))}
            <div>
              <dt className="text-muted-foreground text-xs">Realized gain</dt>
              <dd className="text-foreground">{dollars(data.realizedGain)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">Dividends</dt>
              <dd className="text-foreground">{dollars(data.dividendIncome)}</dd>
            </div>
          </dl>
          <section
            aria-label="Every row"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it
            tabIndex={0}
            className="scrollbar-thin mt-3 max-h-96 overflow-auto"
          >
            <table className="w-full text-left text-sm tabular-nums">
              <thead className="text-muted-foreground bg-card sticky top-0 text-xs">
                <tr>
                  {["Date", "What", "Symbol", "Quantity", "Price", ""].map((name) => (
                    <th key={name} className="py-1.5 pe-3 font-normal">
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {/* What needs a look comes first. */}
                {[
                  ...data.rows.filter((row) => row.status === "problem"),
                  ...data.rows.filter((row) => row.status !== "problem"),
                ].map((row, i) => (
                  <tr
                    // biome-ignore lint/suspicious/noArrayIndexKey: two rows can be the same, and none move
                    key={i}
                    className={cn(
                      "border-border/60 border-t align-top",
                      row.status !== "in" && "text-muted-foreground",
                    )}
                  >
                    <td className="py-1.5 pe-3 whitespace-nowrap">{row.date}</td>
                    <td className="max-w-48 truncate py-1.5 pe-3 first-letter:uppercase">
                      {row.action}
                    </td>
                    <td className="py-1.5 pe-3">{row.symbol}</td>
                    <td className="py-1.5 pe-3">{row.qty}</td>
                    <td className="py-1.5 pe-3">{row.price}</td>
                    <td className="min-w-40 py-1.5 text-xs">
                      {(row.status === "problem" || row.status === "out") && (
                        <span className={cn(row.status === "problem" && "text-rose")}>
                          {STATUS[row.status]}.{" "}
                        </span>
                      )}
                      {row.note}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
      {state === "skipped" ? (
        <Skipped />
      ) : state === "failed" ? (
        <Failed>{result?.error}</Failed>
      ) : state === "done" ? (
        <Done>{result?.note}</Done>
      ) : (
        <ApprovalBar
          props={props}
          approve="Import"
          decline="Don't import"
          working="Importing"
          declined="Not imported"
        />
      )}
    </ActionCard>
  );
}
