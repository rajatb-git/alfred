import type { MoneyWeek } from "@alfred/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import { toast } from "sonner";
import { AlfredMark } from "@/components/alfred/AlfredMark";
import { CountUp } from "@/components/alfred/CountUp";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { NoDevices } from "@/features/notifications/NoDevices";
import { CategoryList, dollars } from "@/features/tools/spending/SpendingCards";
import { openInPlace, showChat } from "@/features/trips/route";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { browserTimezone } from "@/stores/chat-settings";

/** A part of the page, or how to get it when what it needs isn't set up. */
function Part({
  title,
  missing,
  children,
}: {
  title: string;
  missing?: { text: string; url: string };
  children: ReactNode;
}) {
  return (
    <section className="mt-9">
      <h2 className="text-foreground text-sm font-semibold">{title}</h2>
      {missing ? (
        <p className="text-muted-foreground mt-1.5 text-sm">
          <a href={missing.url} onClick={openInPlace} className="underline underline-offset-4">
            {missing.text}
          </a>
        </p>
      ) : (
        children
      )}
    </section>
  );
}

/** The week's money on one page: what the accounts did, what was spent, and what's to pay. */
export function MoneyPage() {
  const client = useQueryClient();
  const id = useId();
  const { data, error } = useQuery({
    queryKey: queryKeys.money,
    queryFn: () =>
      api<MoneyWeek>(`/api/money?${new URLSearchParams({ timezone: browserTimezone() })}`),
    staleTime: 60_000,
  });
  const turn = useMutation({
    mutationFn: (enabled: boolean) =>
      api<{ isOn: boolean }>(
        "/api/money",
        jsonBody({ enabled, timezone: browserTimezone() }, "PUT"),
      ),
    onSuccess: ({ isOn }) =>
      client.setQueryData<MoneyWeek>(queryKeys.money, (week) => week && { ...week, isOn }),
    onError: (problem) => toast.error(problem.message),
  });
  return (
    <div className="scrollbar-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl px-4 pt-4 pb-20 sm:px-8 md:pt-14">
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground mb-4 -ms-2"
          onClick={showChat}
        >
          <ArrowLeftIcon />
          Back to the chat
        </Button>
        {error && <p className="text-rose text-sm">Couldn't load your week: {error.message}</p>}
        {!data && !error && (
          <p role="status" className="text-muted-foreground flex items-center gap-3 text-sm">
            <AlfredMark size={24} isWorking />
            Looking at your week
          </p>
        )}
        {data && (
          <article className="cascade">
            <h1 className="font-display text-foreground text-4xl leading-tight font-medium">
              Your week in money
            </h1>
            <p className="text-muted-foreground mt-1 text-sm">{data.period}</p>
            {data.opening && (
              <p className="text-foreground/90 mt-3 text-lg leading-relaxed">{data.opening}</p>
            )}
            {data.problems.map((problem) => (
              <p key={problem} className="text-rose mt-6 text-sm">
                {problem}
              </p>
            ))}
            {(data.accounts || !data.problems.length) && (
              <Part
                title="Accounts"
                missing={
                  data.accounts
                    ? undefined
                    : {
                        text: "Connect your Portfolio Dashboard to see your accounts",
                        url: "/settings/connections",
                      }
                }
              >
                <ul className="mt-1.5">
                  {data.accounts?.map(({ id, name, worth, change = 0, says }) => (
                    <li
                      key={id}
                      className="border-border/70 flex items-baseline justify-between gap-4 border-b py-2.5 last:border-b-0"
                    >
                      <div className="min-w-0">
                        <p className="text-foreground">{name}</p>
                        <p
                          className={cn(
                            "text-sm",
                            change > 0 && "text-verdigris",
                            change < 0 && "text-rose",
                            !change && "text-muted-foreground",
                          )}
                        >
                          {says}
                        </p>
                      </div>
                      <span className="text-foreground tabular-nums">
                        <CountUp value={worth} format={dollars} />
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="text-muted-foreground mt-2 text-sm">
                  Money you move in or out counts as up or down too.
                </p>
              </Part>
            )}
            <Part
              title="Spending"
              missing={
                data.spending
                  ? undefined
                  : { text: "Connect your cards to see what you spend", url: "/settings/spending" }
              }
            >
              {data.spending && <CategoryList report={data.spending} />}
              {data.spending?.categories.length === 0 && (
                <p className="text-muted-foreground mt-1.5 text-sm">Nothing was spent.</p>
              )}
            </Part>
            <Part
              title="Bills this week"
              missing={
                data.bills
                  ? undefined
                  : {
                      text: data.isReadingBills
                        ? "Not known until Alfred has read your email"
                        : "Let Alfred find your bills in your email",
                      url: "/settings/bills",
                    }
              }
            >
              <ul className="mt-1.5 space-y-1.5">
                {data.bills?.map(({ id, payee, says, isUrgent }) => (
                  <li
                    key={id}
                    className={cn("leading-relaxed", isUrgent ? "text-rose" : "text-foreground/85")}
                  >
                    <a
                      href="/settings/bills"
                      onClick={openInPlace}
                      className="underline-offset-4 hover:underline"
                    >
                      {payee}
                    </a>
                    : {says}
                  </li>
                ))}
              </ul>
              {data.bills?.length === 0 && (
                <p className="text-muted-foreground mt-1.5 text-sm">None.</p>
              )}
            </Part>
            <div className="border-border/70 mt-10 flex items-center gap-3 border-t pt-5 text-sm">
              <Switch
                id={id}
                checked={data.isOn}
                disabled={turn.isPending}
                onCheckedChange={(enabled) => turn.mutate(enabled)}
              />
              <label htmlFor={id}>Notify me of this every Sunday at 9 in the morning</label>
            </div>
            {data.isOn && <NoDevices so="this reaches nobody" />}
          </article>
        )}
      </div>
    </div>
  );
}
