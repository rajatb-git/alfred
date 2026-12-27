import type { BillsListResult, BillUpdateResult, BillView } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { ReceiptTextIcon, RepeatIcon } from "lucide-react";
import type { ReactNode } from "react";
import { gmailThreadUrl } from "@/features/tools/google/format";
import { Line, Problem, Waiting } from "@/features/tools/web/parts";
import { useLivelyList } from "@/hooks/use-lively-list";
import { cn } from "@/lib/utils";

/** Bills and subscriptions, each opening the newest email about it. */
export function BillList({
  bills,
  action,
}: {
  bills: BillView[];
  action?: (bill: BillView) => ReactNode;
}) {
  const rows = useLivelyList();
  return (
    <ul ref={rows} className="mt-2">
      {bills.map((bill) => {
        const Icon = bill.kind === "bill" ? ReceiptTextIcon : RepeatIcon;
        return (
          <li
            key={bill.id}
            className="border-border/70 flex items-start gap-3 border-b py-2.5 last:border-b-0"
          >
            <Icon aria-hidden className="text-brass mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 flex-1 text-sm">
              <a
                href={gmailThreadUrl(bill.account, bill.threadId)}
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground underline-offset-4 hover:underline"
              >
                {bill.payee}
                {bill.ref && `, account ending ${bill.ref}`}
              </a>
              <p className={cn("text-muted-foreground", bill.status === "failed" && "text-rose")}>
                {bill.says}
              </p>
            </div>
            {action?.(bill)}
          </li>
        );
      })}
    </ul>
  );
}

/** bills_list: what's due and what renews. */
export const BillsCard: ToolCallMessagePartComponent<Record<string, never>, BillsListResult> = ({
  result,
  status,
}) => {
  const icon = <ReceiptTextIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking for billing emails
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  const { bills, total, note } = result;
  if (!bills.length) return <Line icon={icon}>{note ?? "No bills in your email"}</Line>;
  return (
    <section
      aria-label="Your bills"
      className="glass-strong border-glass-border my-2 rounded-2xl border px-4 pt-3.5 pb-3 sm:px-5"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <ReceiptTextIcon className="size-3.5" />
        {total ? `Your bills, with ${total}` : "Your bills"}
      </p>
      {note && <p className="text-rose mt-2 text-sm">{note}</p>}
      <BillList bills={bills} />
    </section>
  );
};

/** bills_update: one quiet line. */
export const BillUpdateCard: ToolCallMessagePartComponent<
  { change?: string },
  BillUpdateResult
> = ({ result, status }) => {
  const icon = <ReceiptTextIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Changing your bills
      </Waiting>
    );
  }
  const { bill, note, error } = result;
  if (error) return <Problem icon={icon}>{error}</Problem>;
  return <Line icon={icon}>{note ?? `${bill?.payee ?? "That bill"} is marked as paid`}</Line>;
};
