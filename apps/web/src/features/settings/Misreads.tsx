import type { Misread, MisreadKind } from "@alfred/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LoaderIcon, ThumbsDownIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { personName } from "@/features/tools/google/format";
import { useLivelyList } from "@/hooks/use-lively-list";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { Section } from "./parts";

/** Takes something off the list that Alfred read wrongly in an email. */
export function WrongButton({
  kind,
  id,
  name,
  got,
  listKey,
}: {
  kind: MisreadKind;
  id: string;
  name: string;
  /** What he made of the email. */
  got: string;
  listKey: readonly string[];
}) {
  const client = useQueryClient();
  const report = useMutation({
    mutationFn: () => api<Misread[]>("/api/misreads", jsonBody({ kind, id, got })),
    onSuccess: (misreads) => {
      client.setQueryData(queryKeys.misreads, misreads);
      return client.invalidateQueries({ queryKey: listKey });
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <Button
      variant="ghost"
      size="icon"
      className="text-muted-foreground size-8 pointer-coarse:h-10 pointer-coarse:w-auto pointer-coarse:px-2"
      aria-label={`That's wrong: ${name}`}
      title="That's wrong"
      disabled={report.isPending}
      onClick={() => report.mutate()}
    >
      {report.isPending ? (
        <LoaderIcon className="animate-spin motion-reduce:animate-none" />
      ) : (
        <>
          <ThumbsDownIcon className="pointer-coarse:hidden" />
          {/* A phone can't hover to read what a button does, and the cross beside it looks alike. */}
          <span className="hidden pointer-coarse:inline">Wrong</span>
        </>
      )}
    </Button>
  );
}

function MisreadRow({
  misread,
  path,
  listKey,
}: {
  misread: Misread;
  path: string;
  listKey: readonly string[];
}) {
  const client = useQueryClient();
  const [isFixing, setFixing] = useState(false);
  const [why, setWhy] = useState("");
  const own = `/api/misreads/${misread.id}`;
  const onError = (error: Error) => toast.error(error.message);
  const undo = useMutation({
    mutationFn: () => api<Misread[]>(own, { method: "DELETE" }),
    onSuccess: (misreads) => {
      client.setQueryData(queryKeys.misreads, misreads);
      return client.invalidateQueries({ queryKey: listKey });
    },
    onError,
  });
  const fix = useMutation({
    mutationFn: async () => {
      const misreads = await api<Misread[]>(own, jsonBody({ why }, "PATCH"));
      return { misreads, list: await api(`${path}/check`, { method: "POST" }) };
    },
    onSuccess: ({ misreads, list }) => {
      client.setQueryData(queryKeys.misreads, misreads);
      client.setQueryData(listKey, list);
      setFixing(false);
    },
    onError,
  });
  return (
    <li className="border-border/70 border-b py-3 text-sm last:border-b-0">
      <p className="text-foreground">
        {misread.subject || "(no subject)"}, from {personName(misread.from)}
      </p>
      <p className="text-muted-foreground mt-0.5">Alfred read: {misread.got}</p>
      {misread.why && <p className="text-muted-foreground mt-0.5">You said: {misread.why}</p>}
      {isFixing ? (
        <form
          className="mt-2 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            fix.mutate();
          }}
        >
          <Input
            autoFocus
            required
            maxLength={500}
            className="min-w-56 flex-1"
            aria-label="What's wrong with it"
            placeholder="It should be the full balance"
            value={why}
            onChange={(e) => setWhy(e.target.value)}
          />
          <Button type="submit" disabled={fix.isPending}>
            {fix.isPending && <LoaderIcon className="animate-spin motion-reduce:animate-none" />}
            {fix.isPending ? "Reading" : "Read it again"}
          </Button>
        </form>
      ) : (
        <div className="mt-1.5 flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={undo.isPending}
            onClick={() => undo.mutate()}
          >
            {misread.why ? "Forget this" : "Undo"}
          </Button>
          {!misread.why && (
            <Button variant="ghost" size="sm" onClick={() => setFixing(true)}>
              Only part was wrong
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/** What the owner said was wrong, which Alfred is told of when he reads the next emails. */
export function Misreads({
  kind,
  path,
  listKey,
}: {
  kind: MisreadKind;
  path: string;
  listKey: readonly string[];
}) {
  const rows = useLivelyList();
  const { data } = useQuery({
    queryKey: queryKeys.misreads,
    queryFn: () => api<Misread[]>("/api/misreads"),
  });
  const own = data?.filter((misread) => misread.kind === kind) ?? [];
  if (!own.length) return null;
  return (
    <Section title="What you said was wrong">
      <p className="text-muted-foreground mt-1 max-w-prose text-sm">
        Alfred learns from these when he reads your next emails.
      </p>
      <ul ref={rows} className="mt-1">
        {own.map((misread) => (
          <MisreadRow key={misread.id} misread={misread} path={path} listKey={listKey} />
        ))}
      </ul>
    </Section>
  );
}
