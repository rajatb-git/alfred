import {
  SPENDING_CATEGORIES,
  type SpendingBank,
  type SpendingCategory,
  type SpendingState,
} from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LandmarkIcon, LoaderIcon, XIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";
import { CountUp } from "@/components/alfred/CountUp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { spendingQuery, useSpending } from "@/features/connections/queries";
import { AlertList, CategoryList, dollars } from "@/features/tools/spending/SpendingCards";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { PageHeading, Section, timeAgo } from "./parts";

const link = "text-foreground underline underline-offset-4";

/** One change on the server, whose answer is the page's new state. */
function useChange<T>(request: (input: T) => [path: string, init: RequestInit]) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: T) => {
      const [path, init] = request(input);
      return api<SpendingState>(`/api/spending${path}${spendingQuery()}`, init);
    },
    onSuccess: (data) => client.setQueryData(queryKeys.spending, data),
  });
}

function Keys() {
  const id = useId();
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const save = useChange((body: { clientId: string; secret: string }) => [
    "/keys",
    jsonBody(body, "PUT"),
  ]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({ clientId, secret });
  };
  return (
    <Section title="Connect Plaid">
      <ol className="text-muted-foreground mt-2 max-w-prose list-decimal space-y-1.5 ps-5 text-sm leading-relaxed">
        <li>
          Make a free account at{" "}
          <a
            className={link}
            href="https://dashboard.plaid.com/signup"
            target="_blank"
            rel="noopener noreferrer"
          >
            Plaid
          </a>
          , and ask for the{" "}
          <a
            className={link}
            href="https://dashboard.plaid.com/trial-plan"
            target="_blank"
            rel="noopener noreferrer"
          >
            Trial plan
          </a>
          . It's free for 10 connections.
        </li>
        <li>
          Copy the client ID and the Production secret from{" "}
          <a
            className={link}
            href="https://dashboard.plaid.com/developers/keys"
            target="_blank"
            rel="noopener noreferrer"
          >
            Keys
          </a>
          , and paste them here.
        </li>
      </ol>
      <form onSubmit={submit} className="mt-4 max-w-md space-y-3">
        <div>
          <label htmlFor={`${id}-id`} className="text-foreground text-sm">
            Client ID
          </label>
          <Input
            id={`${id}-id`}
            className="mt-1"
            value={clientId}
            autoComplete="off"
            onChange={(e) => setClientId(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor={`${id}-secret`} className="text-foreground text-sm">
            Production secret
          </label>
          <Input
            id={`${id}-secret`}
            type="password"
            className="mt-1"
            value={secret}
            autoComplete="off"
            onChange={(e) => setSecret(e.target.value)}
          />
        </div>
        {save.isError && (
          <p role="alert" className="text-rose text-sm">
            {save.error.message}
          </p>
        )}
        <Button type="submit" disabled={save.isPending || !clientId.trim() || !secret.trim()}>
          {save.isPending ? "Checking with Plaid" : "Save keys"}
        </Button>
      </form>
    </Section>
  );
}

function BankRow({ bank, onSignIn }: { bank: SpendingBank; onSignIn: () => void }) {
  const [isAsking, setAsking] = useState(false);
  const remove = useChange(() => [`/banks/${encodeURIComponent(bank.id)}`, { method: "DELETE" }]);
  let status = bank.checkedAt ? `Up to date ${timeAgo(bank.checkedAt)}` : "Just connected";
  if (bank.isFilling) status = "Older purchases are still coming in";
  if (bank.error) status = bank.error;
  return (
    <li className="border-border/70 border-b py-3 last:border-b-0" aria-label={bank.name}>
      <div className="flex items-start gap-3">
        <LandmarkIcon aria-hidden className="text-brass mt-0.5 size-4 shrink-0" />
        <div className="min-w-0 flex-1 text-sm">
          <p className="text-foreground">{bank.name}</p>
          {bank.accounts.map((name) => (
            <p key={name} className="text-muted-foreground">
              {name}
            </p>
          ))}
          <p className={bank.error ? "text-rose" : "text-muted-foreground"}>
            {bank.needsSignIn ? "It needs you to sign in again." : status}
          </p>
        </div>
        {bank.needsSignIn && (
          <Button size="sm" onClick={onSignIn}>
            Sign in again
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={() => setAsking(!isAsking)}>
          Remove
        </Button>
      </div>
      {isAsking && (
        <div className="mt-2 ps-7 text-sm">
          <p className="text-muted-foreground max-w-prose">
            This stops Plaid fetching from {bank.name}, and deletes its purchases here. The free
            plan doesn't give the connection back, so adding it again uses another of the 10.
          </p>
          {remove.isError && <p className="text-rose mt-1">{remove.error.message}</p>}
          <Button
            variant="destructive"
            size="sm"
            className="mt-2"
            disabled={remove.isPending}
            onClick={() => remove.mutate(undefined)}
          >
            Remove {bank.name}
          </Button>
        </div>
      )}
    </li>
  );
}

function Budget() {
  const id = useId();
  const [category, setCategory] = useState<SpendingCategory>("Dining");
  const [amount, setAmount] = useState("");
  const save = useChange((body: { category: SpendingCategory; amount: number }) => [
    "/budgets",
    jsonBody(body, "PUT"),
  ]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({ category, amount: Number(amount) }, { onSuccess: () => setAmount("") });
  };
  return (
    <form onSubmit={submit} className="mt-5 flex flex-wrap items-end gap-2">
      <div>
        <label htmlFor={`${id}-category`} className="text-muted-foreground text-xs">
          Budget for
        </label>
        <select
          id={`${id}-category`}
          value={category}
          onChange={(e) => setCategory(e.target.value as SpendingCategory)}
          className="border-input bg-background/40 text-foreground mt-1 block h-9 rounded-md border px-2 text-sm"
        >
          {SPENDING_CATEGORIES.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-amount`} className="text-muted-foreground block text-xs">
          Dollars a month
        </label>
        <Input
          id={`${id}-amount`}
          type="number"
          min="0"
          step="1"
          inputMode="decimal"
          className="mt-1 h-9 w-28"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </div>
      <Button type="submit" variant="outline" className="h-9" disabled={!amount || save.isPending}>
        Set
      </Button>
      <p className="text-muted-foreground w-full text-xs">
        You're told once when a category goes over. 0 takes its budget away.
      </p>
      {save.isError && <p className="text-rose w-full text-sm">{save.error.message}</p>}
    </form>
  );
}

export function SpendingSettings() {
  const client = useQueryClient();
  const state = useSpending();
  const data = state.data;
  // Plaid's page opens from a link of its own, as browsers block one that a script opens late.
  const [url, setUrl] = useState<string | null>(null);
  const start = useMutation({
    mutationFn: (bank?: string) =>
      api<{ url: string }>("/api/spending/link", jsonBody(bank ? { bank } : {})),
    onSuccess: (made) => {
      setUrl(made.url);
      void client.invalidateQueries({ queryKey: queryKeys.spending });
    },
    onError: (error) => toast.error(error.message),
  });
  const sync = useChange(() => ["/sync", { method: "POST" }]);
  const dismiss = useChange((id: string) => [
    `/alerts/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  ]);
  const forget = useChange(() => ["/keys", { method: "DELETE" }]);
  const banks = data?.banks ?? [];

  return (
    <div>
      <PageHeading
        title="Spending"
        more={
          <>
            <p>
              Ask Alfred what you spent, on what and where, and set budgets. You hear about double
              charges, subscriptions that send no email, and refunds that don't come.
            </p>
            <p>
              Plaid, a company that connects banks to apps, brings your transactions in, so it sees
              them too. You sign in on Plaid's page or your bank's own: Alfred never sees the
              password, and only asks to read transactions. He adds them up here, and your own model
              answers about them.
            </p>
          </>
        }
      >
        What your cards were used for.
      </PageHeading>
      {state.isError && (
        <p className="text-rose mt-4 text-sm">Couldn't load your spending: {state.error.message}</p>
      )}
      {data && !data.keys && <Keys />}
      {data?.keys && (
        <Section title="Banks">
          {data.keys === "sandbox" && (
            <p className="text-rose mt-2 text-sm">
              These are Plaid's Sandbox keys, which only reach pretend banks. For your own, remove
              the keys and add the Production secret.
            </p>
          )}
          {banks.length > 0 && (
            <ul className="mt-1">
              {banks.map((bank) => (
                <BankRow key={bank.id} bank={bank} onSignIn={() => start.mutate(bank.id)} />
              ))}
            </ul>
          )}
          {data.isLinking && url ? (
            <div className="border-brass/50 bg-brass/10 mt-3 rounded-xl border p-4 text-sm">
              <p className="text-foreground">
                Sign in at your bank on Plaid's page, then come back here. The card shows up by
                itself.
              </p>
              <div className="mt-3 flex items-center gap-3">
                <Button asChild>
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    Open Plaid
                  </a>
                </Button>
                <span role="status" className="text-muted-foreground flex items-center gap-2">
                  <LoaderIcon className="size-4 animate-spin motion-reduce:animate-none" />
                  Waiting for your sign-in
                </span>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant={banks.length ? "outline" : "default"}
                disabled={start.isPending}
                onClick={() => start.mutate(undefined)}
              >
                {banks.length ? "Add another card" : "Connect a card"}
              </Button>
              {banks.length > 0 ? (
                <Button
                  variant="ghost"
                  disabled={sync.isPending}
                  onClick={() => sync.mutate(undefined)}
                >
                  {sync.isPending ? "Looking" : "Look now"}
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  disabled={forget.isPending}
                  onClick={() => forget.mutate(undefined)}
                >
                  Remove the keys
                </Button>
              )}
            </div>
          )}
          {data.linkError && !data.isLinking && (
            <p className="text-rose mt-3 text-sm">The last sign-in didn't work: {data.linkError}</p>
          )}
        </Section>
      )}
      {data && data.alerts.length > 0 && (
        <Section title="Worth a look">
          <AlertList
            alerts={data.alerts}
            action={(alert) => (
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground size-8 pointer-coarse:size-10 shrink-0"
                aria-label={`Take "${alert.title}" off the list`}
                title="It's fine"
                disabled={dismiss.isPending}
                onClick={() => dismiss.mutate(alert.id)}
              >
                <XIcon />
              </Button>
            )}
          />
        </Section>
      )}
      {data && banks.length > 0 && (
        <Section title="This month">
          <p className="font-display text-foreground mt-1 text-3xl font-medium tabular-nums">
            <CountUp value={data.month.total} format={dollars} />
          </p>
          <p className="text-muted-foreground text-sm">
            {data.month.period}
            {data.month.before &&
              `, next to ${dollars(data.month.before.total)} in ${data.month.before.period}`}
          </p>
          <CategoryList report={data.month} />
          <Budget />
        </Section>
      )}
    </div>
  );
}
