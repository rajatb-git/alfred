import type { ReturnsState, ReturnView } from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useReturns } from "@/features/connections/queries";
import { ReturnList } from "@/features/tools/returns/ReturnsCards";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { MailSwitch } from "./MailSwitch";
import { Misreads, WrongButton } from "./Misreads";
import { PageHeading, Section } from "./parts";

export function ReturnsSettings() {
  const client = useQueryClient();
  const { data, error } = useReturns();
  // Not a toast, as those are out of reach while Settings covers the page.
  const [removed, setRemoved] = useState<ReturnView | null>(null);
  const change = useMutation({
    mutationFn: ({ item, ...body }: { item: ReturnView; isDone: boolean; isSentBack?: boolean }) =>
      api<ReturnsState>(`/api/returns/${item.id}`, jsonBody(body, "PATCH")),
    onSuccess: (state, { item, isDone }) => {
      client.setQueryData(queryKeys.returns, state);
      setRemoved(isDone ? item : null);
    },
    onError: (problem) => toast.error(problem.message),
  });
  return (
    <div>
      <PageHeading
        title="Returns"
        more={
          <>
            <p>
              Alfred reads your order emails for the last day, and reminds you three days before.
            </p>
            <p>
              Many shops leave that day out of their emails. You can tell Alfred in a chat instead,
              such as “I can return the boots to REI until January 20”.
            </p>
            <p>
              Tick what you sent back: with your cards connected, you hear about it if the refund
              doesn't come.
            </p>
          </>
        }
      >
        Until when things you bought can go back.
      </PageHeading>
      <MailSwitch
        path="/api/returns"
        queryKey={queryKeys.returns}
        watch={data}
        label="Find return dates in my email"
        firstLook="The first look goes back three months, so it can take a while."
      />
      {error && <p className="text-rose mt-4 text-sm">Couldn't load returns: {error.message}</p>}
      {removed && (
        <p role="status" className="text-muted-foreground mt-4 text-sm">
          {removed.item} is off the list.{" "}
          <button
            type="button"
            className="text-foreground underline underline-offset-4"
            onClick={() => change.mutate({ item: removed, isDone: false })}
          >
            Undo
          </button>
        </p>
      )}
      {data?.enabled && (
        <Section title="Can still go back">
          {data.returns.length ? (
            <ReturnList
              returns={data.returns}
              action={(item) => (
                <span className="flex shrink-0">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground size-8 pointer-coarse:size-10"
                    aria-label={`I sent back ${item.item}`}
                    title="I sent it back"
                    disabled={change.isPending}
                    onClick={() => change.mutate({ item, isDone: true, isSentBack: true })}
                  >
                    <CheckIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground size-8 pointer-coarse:size-10"
                    aria-label={`I'm keeping ${item.item}`}
                    title="I'm keeping it"
                    disabled={change.isPending}
                    onClick={() => change.mutate({ item, isDone: true })}
                  >
                    <XIcon />
                  </Button>
                  <WrongButton
                    kind="return"
                    id={item.id}
                    name={item.item}
                    got={`${item.item} from ${item.store}. ${item.says}`}
                    listKey={queryKeys.returns}
                  />
                </span>
              )}
            />
          ) : (
            <p className="text-muted-foreground mt-1 text-sm">
              {data?.checkedAt ? "Nothing yet." : "Not known until Alfred has read your email."}
            </p>
          )}
        </Section>
      )}
      {data?.enabled && <Misreads kind="return" path="/api/returns" listKey={queryKeys.returns} />}
    </div>
  );
}
