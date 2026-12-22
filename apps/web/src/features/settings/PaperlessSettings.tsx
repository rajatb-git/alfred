import type { PaperlessCheck, PaperlessRecord } from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileTextIcon, LoaderIcon, MoreHorizontalIcon, PlusIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  paperlessKey,
  paperlessStatusKey,
  usePaperless,
  usePaperlessStatus,
} from "@/features/connections/queries";
import { useFocusOnClose } from "@/hooks/use-focus-on-close";
import { api, jsonBody } from "@/lib/api";
import { Field, FormButtons, Section } from "./parts";

type SaveInput = { url: string; token?: string };

/** Connecting Paperless, or changing its address or token. It stays open until it works. */
function PaperlessForm({
  paperless,
  onDone,
}: {
  paperless: PaperlessRecord | null;
  onDone: () => void;
}) {
  const client = useQueryClient();
  const [url, setUrl] = useState(paperless?.url ?? "");
  const [token, setToken] = useState("");
  const save = useMutation({
    mutationFn: (input: SaveInput) =>
      api<{ paperless: PaperlessRecord; status: PaperlessCheck }>(
        "/api/paperless",
        jsonBody(input, "PUT"),
      ),
    onSuccess: ({ paperless: saved, status }) => {
      client.setQueryData(paperlessKey, saved);
      client.setQueryData(paperlessStatusKey, status);
      toast.success("Connected to Paperless");
      onDone();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ url, ...(token.trim() ? { token: token.trim() } : {}) });
  };
  return (
    <form
      onSubmit={submit}
      data-escape-cancels
      onKeyDown={(e) => e.key === "Escape" && onDone()}
      className="border-border bg-background/30 mt-4 rounded-xl border p-4"
    >
      <p className="text-foreground text-sm font-medium">
        {paperless ? "Change the Paperless connection" : "Connect Paperless"}
      </p>
      <div className="mt-4 space-y-3.5">
        <Field label="Paperless address" hint="The address you open Paperless at.">
          {(id) => (
            <Input
              id={id}
              required
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="http://192.168.1.20:8000"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
        <Field
          label="API token"
          hint={
            paperless
              ? "Leave it empty to keep the saved one."
              : "In Paperless, open the menu at the top right, then My Profile, and copy the API Auth Token."
          }
        >
          {(id) => (
            <Input
              id={id}
              type="password"
              required={!paperless}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
      </div>
      {save.isError && (
        <p role="alert" className="text-rose mt-3.5 text-sm leading-relaxed">
          {save.error.message}
        </p>
      )}
      <FormButtons busy={save.isPending} label={paperless ? "Save" : "Connect"} onCancel={onDone} />
    </form>
  );
}

function PaperlessRow({
  paperless,
  focusRef,
}: {
  paperless: PaperlessRecord;
  /** Takes focus once it's just been connected, as the form that connected it is gone. */
  focusRef: (element: HTMLButtonElement | null) => void;
}) {
  const client = useQueryClient();
  const status = usePaperlessStatus();
  const [editing, setEditing] = useState(false);
  const optionsRef = useFocusOnClose<HTMLButtonElement>(editing);
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => api("/api/paperless", { method: "DELETE" }),
    onSuccess: () => {
      client.setQueryData(paperlessKey, null);
      client.removeQueries({ queryKey: paperlessStatusKey });
      toast.success("Disconnected Paperless");
    },
    onError: (error) => toast.error(error.message),
  });

  if (editing) return <PaperlessForm paperless={paperless} onDone={() => setEditing(false)} />;

  const problem = status.error?.message ?? status.data?.error;
  return (
    <section className="border-border/70 mt-2 flex gap-3.5 border-b py-4" aria-label="Paperless">
      <span
        aria-hidden
        className="bg-brass/15 text-brass flex size-10 shrink-0 items-center justify-center rounded-full [&_svg]:size-5"
      >
        <FileTextIcon />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-foreground truncate font-medium">{new URL(paperless.url).host}</p>
        {status.isFetching ? (
          <p className="text-muted-foreground mt-1.5 flex items-center gap-2 text-sm">
            <LoaderIcon className="size-3.5 animate-spin motion-reduce:animate-none" />
            Checking the connection
          </p>
        ) : problem ? (
          <p className="text-rose mt-1.5 text-sm leading-relaxed">{problem}</p>
        ) : (
          <p className="text-muted-foreground mt-1.5 flex items-center gap-2 text-sm">
            <span aria-hidden className="bg-verdigris size-1.5 rounded-full" />
            Connected to Paperless, {status.data?.documents} documents
          </p>
        )}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground size-8 shrink-0"
            ref={(element) => {
              optionsRef(element);
              focusRef(element);
            }}
            aria-label="Options for Paperless"
          >
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onSelect={() => void status.refetch()}>Test again</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setEditing(true)}>Edit</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirming(true)}>
            Disconnect
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect Paperless?</AlertDialogTitle>
            <AlertDialogDescription>
              Alfred stops seeing your documents and forgets the token. You can connect it again any
              time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

export function PaperlessSettings() {
  const paperless = usePaperless();
  const [adding, setAdding] = useState(false);
  const addRef = useFocusOnClose<HTMLButtonElement>(adding);

  return (
    <Section title="Paperless">
      <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
        Alfred can search your scanned documents and read them to answer a question. It never
        changes anything in Paperless.
      </p>
      {paperless.isError ? (
        <p className="text-rose mt-3 text-sm">Couldn't load Paperless: {paperless.error.message}</p>
      ) : paperless.isPending ? (
        <div className="bg-muted/40 mt-3 h-16 animate-pulse rounded-xl motion-reduce:animate-none" />
      ) : paperless.data ? (
        <PaperlessRow paperless={paperless.data} focusRef={addRef} />
      ) : adding ? (
        <PaperlessForm paperless={null} onDone={() => setAdding(false)} />
      ) : (
        <Button ref={addRef} variant="outline" className="mt-4" onClick={() => setAdding(true)}>
          <PlusIcon />
          Connect Paperless
        </Button>
      )}
    </Section>
  );
}
