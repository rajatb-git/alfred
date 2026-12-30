import type { BillsState, BillView } from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, LoaderIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useBills } from "@/features/connections/queries";
import { BillList } from "@/features/tools/bills/BillsCard";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { browserTimezone } from "@/stores/chat-settings";
import { Misreads, WrongButton } from "./Misreads";
import { PageHeading, Section, timeAgo } from "./parts";

export function BillsSettings() {
  const client = useQueryClient();
  const state = useBills();
  const switchId = useId();
  // Not a toast, as those are out of reach while Settings covers the page.
  const [changed, setChanged] = useState<{ bill: BillView; paid?: boolean } | null>(null);
  const keep = (data: BillsState) => client.setQueryData(queryKeys.bills, data);
  const onError = (error: Error) => toast.error(error.message);
  const check = useMutation({
    mutationFn: () => api<BillsState>("/api/bills/check", { method: "POST" }),
    onSuccess: keep,
    onError,
  });
  const turn = useMutation({
    mutationFn: (enabled: boolean) =>
      api<BillsState>("/api/bills", jsonBody({ enabled, timezone: browserTimezone() }, "PUT")),
    onSuccess: (data) => {
      keep(data);
      // Joins the first look, which has already started, so its results show when it's done.
      if (data.enabled) check.mutate();
    },
    onError,
  });
  const change = useMutation({
    mutationFn: ({ bill, ...body }: { bill: BillView; paid?: boolean; hidden?: boolean }) =>
      api<BillsState>(`/api/bills/${bill.id}`, jsonBody(body, "PATCH")),
    onSuccess: (data, { bill, paid, hidden }) => {
      keep(data);
      setChanged(paid || hidden ? { bill, paid } : null);
    },
    onError,
  });
  const data = state.data;
  const bills = data?.bills ?? [];
  const section = (title: string, kind: BillView["kind"], none: string) => {
    const shown = bills.filter((bill) => bill.kind === kind);
    return (
      <Section title={title}>
        {kind === "subscription" && data?.total && (
          <p className="text-foreground mt-1 text-sm">{data.total}</p>
        )}
        {shown.length ? (
          <BillList
            bills={shown}
            action={(bill) => (
              <span className="flex shrink-0">
                {(bill.status === "failed" || (bill.kind === "bill" && bill.status === "due")) && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground size-8 pointer-coarse:size-10"
                    aria-label={`Mark ${bill.payee} as paid`}
                    title="Mark as paid"
                    disabled={change.isPending}
                    onClick={() => change.mutate({ bill, paid: true })}
                  >
                    <CheckIcon />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground size-8 pointer-coarse:size-10"
                  aria-label={`Remove ${bill.payee}`}
                  title="Remove"
                  disabled={change.isPending}
                  onClick={() => change.mutate({ bill, hidden: true })}
                >
                  <XIcon />
                </Button>
                <WrongButton
                  kind="bill"
                  id={bill.id}
                  name={bill.payee}
                  got={`${bill.payee}. ${bill.says}`}
                  listKey={queryKeys.bills}
                />
              </span>
            )}
          />
        ) : (
          <p className="text-muted-foreground mt-1 text-sm">
            {data?.enabled && (check.isPending || !data.checkedAt)
              ? "Not known until Alfred has read your email."
              : none}
          </p>
        )}
      </Section>
    );
  };

  return (
    <div>
      <PageHeading
        title="Bills"
        more={
          <>
            <p>
              Alfred looks every half hour. It notifies you three days before a bill is due, before
              a trial ends or a yearly plan renews, and when a price goes up.
            </p>
            <p>It can't pay or cancel anything.</p>
          </>
        }
      >
        What's due and what you subscribe to, from your billing emails.
      </PageHeading>
      <label htmlFor={switchId} className="mt-5 flex items-center gap-2.5 text-sm">
        <Switch
          id={switchId}
          checked={data?.enabled ?? false}
          disabled={!data || turn.isPending}
          onCheckedChange={(on) => turn.mutate(on)}
        />
        Find my bills and subscriptions in my email
      </label>
      {state.isError && (
        <p className="text-rose mt-4 text-sm">Couldn't load bills: {state.error.message}</p>
      )}
      {data?.enabled && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            disabled={check.isPending}
            onClick={() => check.mutate()}
          >
            {check.isPending && <LoaderIcon className="animate-spin motion-reduce:animate-none" />}
            {check.isPending ? "Reading billing emails" : "Look now"}
          </Button>
          {data.checkedAt && !check.isPending && (
            <p className="text-muted-foreground text-sm">Last looked {timeAgo(data.checkedAt)}</p>
          )}
          {!data.checkedAt && (
            <p className="text-muted-foreground w-full text-sm">
              The first look goes back a few months, and a year for yearly plans, so it can take a
              while. You can leave this page.
            </p>
          )}
        </div>
      )}
      {data?.enabled && data.error && !check.isPending && (
        <p className="text-rose mt-3 text-sm">The last look didn't work: {data.error}</p>
      )}
      {changed && (
        <p role="status" className="text-muted-foreground mt-4 text-sm">
          {changed.paid
            ? `Marked ${changed.bill.payee} as paid.`
            : `Removed ${changed.bill.payee}. Its next emails won't bring it back.`}{" "}
          <button
            type="button"
            className="text-foreground underline underline-offset-4"
            onClick={() =>
              change.mutate({
                bill: changed.bill,
                ...(changed.paid ? { paid: false } : { hidden: false }),
              })
            }
          >
            Undo
          </button>
        </p>
      )}
      {data && (data.enabled || bills.length > 0) && (
        <>
          {section("Bills", "bill", "No bills in your email.")}
          {section("Subscriptions", "subscription", "No subscriptions in your email.")}
          <Misreads kind="bill" path="/api/bills" listKey={queryKeys.bills} />
        </>
      )}
    </div>
  );
}
