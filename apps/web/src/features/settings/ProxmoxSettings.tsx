import type { ProxmoxCheck, ProxmoxRecord } from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LoaderIcon, MoreHorizontalIcon, PlusIcon, ServerIcon } from "lucide-react";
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
  proxmoxKey,
  proxmoxStatusKey,
  useProxmox,
  useProxmoxStatus,
} from "@/features/connections/queries";
import { useFocusOnClose } from "@/hooks/use-focus-on-close";
import { api, jsonBody } from "@/lib/api";
import { Field, Fold, FormButtons } from "./parts";

type SaveInput = { url: string; tokenId: string; secret?: string };

/** Connecting Proxmox, or changing its address or token. It stays open until it works. */
function ProxmoxForm({ proxmox, onDone }: { proxmox: ProxmoxRecord | null; onDone: () => void }) {
  const client = useQueryClient();
  const [url, setUrl] = useState(proxmox?.url ?? "");
  const [tokenId, setTokenId] = useState(proxmox?.tokenId ?? "");
  const [secret, setSecret] = useState("");
  const save = useMutation({
    mutationFn: (input: SaveInput) =>
      api<{ proxmox: ProxmoxRecord; status: ProxmoxCheck }>("/api/proxmox", jsonBody(input, "PUT")),
    onSuccess: ({ proxmox: saved, status }) => {
      client.setQueryData(proxmoxKey, saved);
      client.setQueryData(proxmoxStatusKey, status);
      toast.success("Connected to Proxmox");
      onDone();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ url, tokenId, ...(secret.trim() ? { secret: secret.trim() } : {}) });
  };
  return (
    <form
      onSubmit={submit}
      data-escape-cancels
      onKeyDown={(e) => e.key === "Escape" && onDone()}
      className="border-border bg-background/30 mt-4 rounded-xl border p-4"
    >
      <p className="text-foreground text-sm font-medium">
        {proxmox ? "Change the Proxmox connection" : "Connect Proxmox"}
      </p>
      <div className="mt-4 space-y-3.5">
        <Field
          label="Proxmox address"
          hint="The address you open Proxmox at. Alfred remembers the certificate it shows now and trusts only that one."
        >
          {(id) => (
            <Input
              id={id}
              required
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://192.168.1.10:8006"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
        <Field
          label="Token ID"
          hint="In Proxmox, open Datacenter, Permissions, API Tokens. The setup guide has the commands that make one with only the permissions Alfred needs."
        >
          {(id) => (
            <Input
              id={id}
              required
              value={tokenId}
              onChange={(e) => setTokenId(e.target.value)}
              placeholder="alfred@pve!alfred"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
          )}
        </Field>
        <Field
          label="Token secret"
          hint={
            proxmox
              ? "Leave it empty to keep the saved one."
              : "Proxmox shows it once, when you make the token."
          }
        >
          {(id) => (
            <Input
              id={id}
              type="password"
              required={!proxmox}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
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
      <FormButtons busy={save.isPending} label={proxmox ? "Save" : "Connect"} onCancel={onDone} />
    </form>
  );
}

function ProxmoxRow({
  proxmox,
  focusRef,
}: {
  proxmox: ProxmoxRecord;
  /** Takes focus once it's just been connected, as the form that connected it is gone. */
  focusRef: (element: HTMLButtonElement | null) => void;
}) {
  const client = useQueryClient();
  const status = useProxmoxStatus();
  const [editing, setEditing] = useState(false);
  const optionsRef = useFocusOnClose<HTMLButtonElement>(editing);
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => api("/api/proxmox", { method: "DELETE" }),
    onSuccess: () => {
      client.setQueryData(proxmoxKey, null);
      client.removeQueries({ queryKey: proxmoxStatusKey });
      toast.success("Disconnected Proxmox");
    },
    onError: (error) => toast.error(error.message),
  });

  if (editing) return <ProxmoxForm proxmox={proxmox} onDone={() => setEditing(false)} />;

  const problem = status.error?.message ?? status.data?.error;
  return (
    <section className="border-border/70 mt-2 flex gap-3.5 border-b py-4" aria-label="Proxmox">
      <span
        aria-hidden
        className="bg-brass/15 text-brass flex size-10 shrink-0 items-center justify-center rounded-full [&_svg]:size-5"
      >
        <ServerIcon />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-foreground truncate font-medium">{new URL(proxmox.url).host}</p>
        <p className="text-muted-foreground truncate text-sm">{proxmox.tokenId}</p>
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
            Connected to Proxmox {status.data?.version}, {status.data?.guests} machines
          </p>
        )}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground size-8 pointer-coarse:size-10 shrink-0"
            ref={(element) => {
              optionsRef(element);
              focusRef(element);
            }}
            aria-label="Options for Proxmox"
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
            <AlertDialogTitle>Disconnect Proxmox?</AlertDialogTitle>
            <AlertDialogDescription>
              Alfred stops seeing your server and forgets the token. To cancel the token itself,
              remove it in Proxmox. You can connect it again any time.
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

export function ProxmoxSettings() {
  const proxmox = useProxmox();
  const [adding, setAdding] = useState(false);
  const addRef = useFocusOnClose<HTMLButtonElement>(adding);

  return (
    <Fold
      title="Proxmox"
      status={proxmox.data ? "Connected" : "Look after your server"}
      isOn={Boolean(proxmox.data)}
    >
      <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
        Alfred can see your virtual machines and containers, storage and backups, start a machine
        and back one up. Shutting down, stopping and rebooting wait for your OK.
      </p>
      {proxmox.isError ? (
        <p className="text-rose mt-3 text-sm">Couldn't load Proxmox: {proxmox.error.message}</p>
      ) : proxmox.isPending ? (
        <div className="bg-muted/40 mt-3 h-16 animate-pulse rounded-xl motion-reduce:animate-none" />
      ) : proxmox.data ? (
        <ProxmoxRow proxmox={proxmox.data} focusRef={addRef} />
      ) : adding ? (
        <ProxmoxForm proxmox={null} onDone={() => setAdding(false)} />
      ) : (
        <Button ref={addRef} variant="outline" className="mt-4" onClick={() => setAdding(true)}>
          <PlusIcon />
          Connect Proxmox
        </Button>
      )}
    </Fold>
  );
}
