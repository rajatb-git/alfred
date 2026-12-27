import type { HomeAssistantRecord, HomeAssistantStatus } from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { HouseIcon, LoaderIcon, MoreHorizontalIcon, PlusIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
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
  homeKey,
  homeStatusKey,
  useHomeAssistant,
  useHomeStatus,
} from "@/features/connections/queries";
import { useFocusOnClose } from "@/hooks/use-focus-on-close";
import { api, jsonBody } from "@/lib/api";
import { Field, Fold, FormButtons } from "./parts";

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

type SaveInput = { url: string; token?: string; name?: string };

/** Connecting Home Assistant, or changing its address, token or name. */
function HomeForm({ home, onDone }: { home: HomeAssistantRecord | null; onDone: () => void }) {
  const client = useQueryClient();
  const [url, setUrl] = useState(home?.url ?? "");
  const [token, setToken] = useState("");
  const [name, setName] = useState(home?.name ?? "");
  const save = useMutation({
    mutationFn: (input: SaveInput) =>
      api<{ home: HomeAssistantRecord; status: HomeAssistantStatus }>(
        "/api/home",
        jsonBody(input, "PUT"),
      ),
    onSuccess: ({ home: saved, status }) => {
      client.setQueryData(homeKey, saved);
      client.setQueryData(homeStatusKey, status);
      if (status.ok) toast.success(`Connected to ${status.locationName ?? saved.name}`);
      else {
        toast.error("Saved, but it isn't connected", {
          description: status.error ?? "Alfred couldn't reach Home Assistant.",
          duration: 6000,
        });
      }
      onDone();
    },
    onError: (error) => toast.error(error.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({
      url,
      ...(token.trim() ? { token: token.trim() } : {}),
      ...(name.trim() ? { name: name.trim() } : {}),
    });
  };
  return (
    <form
      onSubmit={submit}
      data-escape-cancels
      onKeyDown={(e) => e.key === "Escape" && onDone()}
      className="border-border bg-background/30 mt-4 rounded-xl border p-4"
    >
      <p className="text-foreground text-sm font-medium">
        {home ? `Change ${home.name}` : "Connect Home Assistant"}
      </p>
      <div className="mt-4 space-y-3.5">
        <Field label="Address" hint="The address you open Home Assistant at.">
          {(id) => (
            <Input
              id={id}
              required
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="http://homeassistant.local:8123"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
        <Field
          label="Long-lived access token"
          hint={
            home
              ? "Leave it empty to keep the saved one."
              : "In Home Assistant, open your profile, then Security, and create a long-lived access token. Use an administrator's token so Alfred can see rooms and automations."
          }
        >
          {(id) => (
            <Input
              id={id}
              type="password"
              required={!home}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
        <Field label="Name" hint="What Alfred calls it. Optional.">
          {(id) => (
            <Input
              id={id}
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
              placeholder="Home"
            />
          )}
        </Field>
      </div>
      <FormButtons busy={save.isPending} label={home ? "Save" : "Connect"} onCancel={onDone} />
    </form>
  );
}

/** Whether Alfred got through, in one line. */
function StatusLine({
  status,
  onFix,
}: {
  status: ReturnType<typeof useHomeStatus>;
  onFix: () => void;
}) {
  if (status.isPending || status.isFetching) {
    return (
      <p className="text-muted-foreground mt-1.5 flex items-center gap-2 text-sm">
        <LoaderIcon className="size-3.5 animate-spin motion-reduce:animate-none" />
        <span className="shimmer motion-reduce:animate-none">Checking the connection</span>
      </p>
    );
  }
  const result = status.data;
  if (status.isError || !result?.ok) {
    return (
      <div className="mt-1.5 text-sm">
        <p className="text-rose leading-relaxed">
          {result?.error ?? status.error?.message ?? "Alfred couldn't reach Home Assistant."}
        </p>
        <div className="mt-1.5 flex gap-3">
          <button
            type="button"
            className="text-foreground underline underline-offset-4"
            onClick={() => void status.refetch()}
          >
            Test again
          </button>
          <button
            type="button"
            className="text-foreground underline underline-offset-4"
            onClick={onFix}
          >
            Change the address or token
          </button>
        </div>
      </div>
    );
  }
  const where = result.locationName ? `Connected to ${result.locationName}` : "Connected";
  const count = result.entities === undefined ? "" : `, ${result.entities} entities`;
  return (
    <p className="text-muted-foreground mt-1.5 flex items-center gap-2 text-sm">
      <motion.span
        aria-hidden
        initial={{ scale: 0.4, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="bg-verdigris size-1.5 rounded-full"
        style={{ boxShadow: "0 0 6px var(--verdigris)" }}
      />
      {where}
      {count}
    </p>
  );
}

function HomeRow({
  home,
  focusRef,
}: {
  home: HomeAssistantRecord;
  /** Takes focus once it's just been connected, as the form that connected it is gone. */
  focusRef: (element: HTMLButtonElement | null) => void;
}) {
  const client = useQueryClient();
  const status = useHomeStatus(true);
  const [editing, setEditing] = useState(false);
  const optionsRef = useFocusOnClose<HTMLButtonElement>(editing);
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => api("/api/home", { method: "DELETE" }),
    onSuccess: () => {
      client.setQueryData(homeKey, null);
      client.removeQueries({ queryKey: homeStatusKey });
      toast.success(`Disconnected ${home.name}`);
    },
    onError: (error) => toast.error(error.message),
  });

  if (editing) return <HomeForm home={home} onDone={() => setEditing(false)} />;

  return (
    <section className="border-border/70 mt-2 flex gap-3.5 border-b py-4" aria-label={home.name}>
      <span
        aria-hidden
        className="bg-brass/15 text-brass flex size-10 shrink-0 items-center justify-center rounded-full [&_svg]:size-5"
      >
        <HouseIcon />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-foreground truncate font-medium">{home.name}</p>
        <p className="text-muted-foreground truncate text-sm">{new URL(home.url).host}</p>
        <StatusLine status={status} onFix={() => setEditing(true)} />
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
            aria-label={`Options for ${home.name}`}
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
            <AlertDialogTitle>Disconnect {home.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Alfred stops controlling your home and forgets the token. Chats keep what they already
              showed. You can connect it again any time.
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

export function HomeAssistantSettings() {
  const home = useHomeAssistant();
  const [adding, setAdding] = useState(false);
  const addRef = useFocusOnClose<HTMLButtonElement>(adding);

  return (
    <Fold
      title="Home Assistant"
      status={home.data ? `Connected to ${new URL(home.data.url).host}` : "Run your home"}
      isOn={Boolean(home.data)}
    >
      <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
        Alfred can see every device, change anything, read the history and logbook, edit
        automations, look through cameras and send notifications. Locks, the alarm and garage doors
        wait for your OK; everything else happens straight away.
      </p>
      {home.isError && (
        <p className="text-rose mt-3 text-sm">Couldn't load Home Assistant: {home.error.message}</p>
      )}
      {home.isPending ? (
        <div className="bg-muted/40 mt-3 h-16 animate-pulse rounded-xl motion-reduce:animate-none" />
      ) : home.data ? (
        <HomeRow home={home.data} focusRef={addRef} />
      ) : (
        <AnimatePresence mode="wait" initial={false}>
          {adding ? (
            <motion.div
              key="form"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.22, ease: EASE_OUT }}
            >
              <HomeForm home={null} onDone={() => setAdding(false)} />
            </motion.div>
          ) : (
            <motion.div
              key="button"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="mt-4"
            >
              <Button ref={addRef} variant="outline" onClick={() => setAdding(true)}>
                <PlusIcon />
                Connect Home Assistant
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </Fold>
  );
}
