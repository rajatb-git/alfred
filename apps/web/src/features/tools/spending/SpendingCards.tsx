import type { SpendingAlert, SpendingChange, SpendingCheck, SpendingReport } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { WalletIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Line, Problem, Waiting } from "@/features/tools/web/parts";
import { useLivelyList } from "@/hooks/use-lively-list";
import { cn } from "@/lib/utils";

export const dollars = (amount: number) =>
  amount.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** Each category with what was spent, and how much of its budget that is. */
export function CategoryList({ report }: { report: Pick<SpendingReport, "categories"> }) {
  const most = Math.max(...report.categories.map(({ spent }) => spent), 1);
  return (
    <ul className="mt-3 space-y-2.5">
      {report.categories.map(({ name, spent, budget }, i) => {
        const isOver = Boolean(budget && spent > budget);
        const share = Math.max(0, Math.min(1, spent / (budget ?? most)));
        return (
          <li key={name} className="text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-foreground">{name}</span>
              <span className={cn("tabular-nums", isOver ? "text-rose" : "text-foreground")}>
                {dollars(spent)}
                {budget && <span className="text-muted-foreground"> of {dollars(budget)}</span>}
              </span>
            </div>
            <div aria-hidden className="bg-muted/60 mt-1 h-1.5 overflow-hidden rounded-full">
              <div
                className={cn("bar-fill h-full rounded-full", isOver ? "bg-rose" : "bg-brass")}
                style={{ width: `${share * 100}%`, animationDelay: `${i * 60}ms` }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** spending_report: what was spent, on what and where. */
export const SpendingCard: ToolCallMessagePartComponent<
  Record<string, unknown>,
  SpendingReport
> = ({ result, status }) => {
  const [isOpen, setOpen] = useState(false);
  const icon = <WalletIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking at your spending
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  const { period, total, before, entries, count, note } = result;
  if (!count) return <Line icon={icon}>{note ?? `Nothing was spent, ${period}`}</Line>;
  return (
    <section
      aria-label="Your spending"
      className="glass-strong border-glass-border my-2 rounded-2xl border px-4 pt-3.5 pb-4 sm:px-5"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <WalletIcon className="size-3.5" />
        {period}
      </p>
      <p className="font-display text-foreground mt-1.5 text-3xl leading-tight font-medium tabular-nums">
        {dollars(total)}
      </p>
      {before && (
        <p className="text-muted-foreground text-sm">
          {dollars(before.total)} in {before.period}
        </p>
      )}
      {note && <p className="text-rose mt-2 text-sm">{note}</p>}
      <CategoryList report={result} />
      <button
        type="button"
        className="text-muted-foreground hover:text-foreground mt-4 text-sm underline underline-offset-4"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
      >
        {isOpen
          ? "Hide the purchases"
          : count === 1
            ? "Show the purchase"
            : `Show ${count} purchases`}
      </button>
      {isOpen && (
        <ul className="mt-2">
          {entries.map((entry) => (
            <li
              key={entry.id}
              className="border-border/70 flex justify-between gap-3 border-t py-2 text-sm"
            >
              <span className="min-w-0">
                <span className="text-foreground block truncate">{entry.merchant}</span>
                <span className="text-muted-foreground block text-xs">
                  {new Date(`${entry.date}T12:00:00`).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
                  , {entry.account}
                  {entry.pending && ", not settled yet"}
                </span>
              </span>
              <span className="text-foreground shrink-0 tabular-nums">{dollars(entry.amount)}</span>
            </li>
          ))}
          {count > entries.length && (
            <li className="border-border/70 text-muted-foreground border-t pt-2 text-sm">
              These are the newest {entries.length}. Ask about a category or a shop to see others.
            </li>
          )}
        </ul>
      )}
    </section>
  );
};

/** spending_budget and spending_move: one quiet line. */
export const SpendingChangeCard: ToolCallMessagePartComponent<
  Record<string, unknown>,
  SpendingChange
> = ({ result, status }) => {
  const icon = <WalletIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Changing your budget
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  return <Line icon={icon}>{result.says}</Line>;
};

/** What may be off on the owner's cards. */
export function AlertList({
  alerts,
  action,
}: {
  alerts: SpendingAlert[];
  action?: (alert: SpendingAlert) => ReactNode;
}) {
  const rows = useLivelyList();
  return (
    <ul ref={rows} className="mt-2">
      {alerts.map((alert) => (
        <li
          key={alert.id}
          className="border-border/70 flex items-start gap-3 border-b py-2.5 last:border-b-0"
        >
          <WalletIcon aria-hidden className="text-brass mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="text-foreground">{alert.title}</p>
            <p className="text-muted-foreground">{alert.says}</p>
          </div>
          {action?.(alert)}
        </li>
      ))}
    </ul>
  );
}

/** spending_check: what's worth a look. */
export const SpendingCheckCard: ToolCallMessagePartComponent<
  Record<string, unknown>,
  SpendingCheck
> = ({ result, status }) => {
  const icon = <WalletIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking over your cards
      </Waiting>
    );
  }
  if (!result.alerts.length) return <Line icon={icon}>{result.note}</Line>;
  return (
    <section
      aria-label="Worth a look on your cards"
      className="glass-strong border-glass-border my-2 rounded-2xl border px-4 pt-3.5 pb-3 sm:px-5"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <WalletIcon className="size-3.5" />
        Worth a look on your cards
      </p>
      <AlertList alerts={result.alerts} />
    </section>
  );
};
