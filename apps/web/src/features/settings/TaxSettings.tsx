import type { TaxPaperView, TaxState } from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, XIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTax } from "@/features/connections/queries";
import { TaxList } from "@/features/tools/tax/TaxCards";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { MailSwitch } from "./MailSwitch";
import { Misreads, WrongButton } from "./Misreads";
import { Field, OpensForm, PageHeading, Section } from "./parts";

export function TaxSettings() {
  const client = useQueryClient();
  const { data, error } = useTax();
  const [payer, setPayer] = useState("");
  const [form, setForm] = useState("");
  const [removed, setRemoved] = useState<TaxPaperView | null>(null);
  const onError = (problem: Error) => toast.error(problem.message);
  const add = useMutation({
    mutationFn: () => api<TaxState>("/api/tax/papers", jsonBody({ payer, form })),
    onSuccess: (state) => {
      client.setQueryData(queryKeys.tax, state);
      setPayer("");
      setForm("");
    },
    onError,
  });
  const change = useMutation({
    mutationFn: ({
      paper,
      ...body
    }: {
      paper: TaxPaperView;
      isReady?: boolean;
      isHidden?: boolean;
    }) => api<TaxState>(`/api/tax/papers/${paper.id}`, jsonBody(body, "PATCH")),
    onSuccess: (state, { paper, isHidden }) => {
      client.setQueryData(queryKeys.tax, state);
      setRemoved(isHidden ? paper : null);
    },
    onError,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate();
  };
  return (
    <div>
      <PageHeading
        title="Tax forms"
        more={
          <>
            <p>
              Alfred notices the emails that say a form is ready, and tells you when one is late.
              Whoever sent you one last year is on the list already.
            </p>
            <p>It only collects them, and gives no tax advice.</p>
          </>
        }
      >
        Which W-2s and 1099s are here, and which are missing.
      </PageHeading>
      <MailSwitch
        path="/api/tax"
        queryKey={queryKeys.tax}
        watch={data}
        label="Find my tax forms in my email"
        firstLook="The first look goes back a year, so it can take a while."
      />
      {error && <p className="text-rose mt-4 text-sm">Couldn't load tax forms: {error.message}</p>}
      {removed && (
        <p role="status" className="text-muted-foreground mt-4 text-sm">
          {removed.payer} is off the list.{" "}
          <button
            type="button"
            className="text-foreground underline underline-offset-4"
            onClick={() => change.mutate({ paper: removed, isHidden: false })}
          >
            Undo
          </button>
        </p>
      )}
      {data?.enabled && (
        <Section title={`For ${data.year}`}>
          <p className="text-muted-foreground mt-1 text-sm">{data.summary}</p>
          <TaxList
            papers={data.papers}
            action={(paper) => (
              <span className="flex shrink-0">
                {paper.status !== "ready" && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground size-8 pointer-coarse:size-10"
                    aria-label={`I have the form from ${paper.payer}`}
                    title="I have it"
                    disabled={change.isPending}
                    onClick={() => change.mutate({ paper, isReady: true })}
                  >
                    <CheckIcon />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground size-8 pointer-coarse:size-10"
                  aria-label={`Take ${paper.payer} off the list`}
                  title="It won't come"
                  disabled={change.isPending}
                  onClick={() => change.mutate({ paper, isHidden: true })}
                >
                  <XIcon />
                </Button>
                {paper.threadId && (
                  <WrongButton
                    kind="tax"
                    id={paper.id}
                    name={paper.payer}
                    got={`${paper.payer}. ${paper.says}`}
                    listKey={queryKeys.tax}
                  />
                )}
              </span>
            )}
          />
          <OpensForm label="Add a form you expect">
            <form onSubmit={submit} className="mt-5 flex flex-wrap items-end gap-3">
              <Field label="Who else sends you one">
                {(id) => (
                  <Input
                    id={id}
                    required
                    maxLength={80}
                    placeholder="Your employer"
                    value={payer}
                    onChange={(e) => setPayer(e.target.value)}
                  />
                )}
              </Field>
              <Field label="Form, if you know it">
                {(id) => (
                  <Input
                    id={id}
                    maxLength={40}
                    placeholder="W-2"
                    className="w-36"
                    value={form}
                    onChange={(e) => setForm(e.target.value)}
                  />
                )}
              </Field>
              <Button type="submit" variant="outline" disabled={add.isPending || !payer.trim()}>
                Add
              </Button>
            </form>
          </OpensForm>
        </Section>
      )}
      {data?.enabled && <Misreads kind="tax" path="/api/tax" listKey={queryKeys.tax} />}
    </div>
  );
}
