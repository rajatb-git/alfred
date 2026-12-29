import type { GoogleAccountRecord, GoogleStatus } from "@alfred/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangleIcon, MoreHorizontalIcon, PlusIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type FormEvent, useId, useState } from "react";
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
import { useAccountTone, useGoogleAccounts } from "@/features/tools/google/parts";
import { useFocusOnClose } from "@/hooks/use-focus-on-close";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { CopyField } from "./CopyField";
import { ICloudAccount } from "./ICloudAccount";
import { PageHeading, Section } from "./parts";

const SCOPES = {
  mail: "https://www.googleapis.com/auth/gmail.modify",
  calendar: "https://www.googleapis.com/auth/calendar.events",
  tasks: "https://www.googleapis.com/auth/tasks",
  drive: "https://www.googleapis.com/auth/drive.readonly",
  contacts: "https://www.googleapis.com/auth/contacts.readonly",
};

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

function useGoogleStatus() {
  return useQuery({
    queryKey: [...queryKeys.google, "status"],
    queryFn: () => api<GoogleStatus>("/api/google/status"),
  });
}

/** Sends the browser to Google's sign-in, which comes back to this page. */
async function connect(email?: string) {
  try {
    const query = email ? `?${new URLSearchParams({ account: email })}` : "";
    const { url } = await api<{ url: string }>(`/api/google/connect${query}`);
    window.location.assign(url);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "Couldn't start connecting.");
  }
}

const PROBLEMS: Record<NonNullable<GoogleStatus["redirectProblem"]>, (url: URL) => string> = {
  ip: (url) => `Alfred's address, ${url.host}, is an IP address.`,
  "private-name": (url) => `Alfred's address, ${url.host}, is a name only your network knows.`,
  http: (url) => `Alfred's address, ${url.host}, doesn't use https.`,
};

/** Why Google can't come back to Alfred's own address, and the tunnel that gets round it. */
function TunnelAdvice({ status }: { status: GoogleStatus }) {
  const url = new URL(status.publicUrl);
  const why = status.redirectProblem ? PROBLEMS[status.redirectProblem](url) : "";
  const command = `ssh -L ${status.port}:localhost:${status.port} root@${window.location.hostname}`;
  return (
    <div className="border-brass/40 bg-brass/5 mt-4 rounded-xl border p-4">
      <p className="text-foreground flex items-start gap-2 text-sm font-medium">
        <AlertTriangleIcon className="text-brass mt-0.5 size-4 shrink-0" />
        Connect accounts through an SSH tunnel
      </p>
      <p className="text-muted-foreground mt-1.5 text-sm leading-relaxed">
        {why} Google only sends a sign-in back to an https web address or to localhost. A tunnel
        lets this computer reach Alfred at localhost for the few seconds connecting takes. You only
        need it to connect; using the accounts afterwards works from anywhere.
      </p>
      <ol className="text-foreground/90 mt-3 list-decimal space-y-3 ps-5 text-sm">
        {status.configured && (
          <li>
            In the Google Cloud console, check that your OAuth client lists this redirect URI:
            <CopyField label="Redirect URI" value={status.tunnelRedirectUri} />
          </li>
        )}
        <li>
          On this computer, open a terminal and run:
          <CopyField label="Tunnel command" value={command} />
        </li>
        <li>
          Leave it running and open{" "}
          <a
            className="text-brass underline underline-offset-4"
            href={`http://localhost:${status.port}/settings/accounts`}
          >
            localhost:{status.port}
          </a>
          , sign in, and connect from there.
        </li>
      </ol>
    </div>
  );
}

/** Getting a Google client ID, for an Alfred that doesn't have one yet. */
function SetupSteps({ status }: { status: GoogleStatus }) {
  const redirect = status.lanWarning ? status.tunnelRedirectUri : status.redirectUri;
  return (
    <div className="border-border bg-background/30 mt-4 rounded-xl border p-4">
      <p className="text-foreground text-sm font-medium">First, give Alfred a Google client ID</p>
      <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
        Google needs to know Alfred before it lets you connect. This takes about five minutes, once.
      </p>
      <ol className="text-foreground/90 mt-3 list-decimal space-y-3.5 ps-5 text-sm leading-relaxed">
        <li>
          In the{" "}
          <a
            className="text-brass underline underline-offset-4"
            href="https://console.cloud.google.com/apis/library"
            target="_blank"
            rel="noopener noreferrer"
          >
            Google Cloud console
          </a>
          , create a project and turn on the Gmail, Google Calendar, Google Tasks, Google Drive and
          People (contacts) APIs.
        </li>
        <li>
          Set up the OAuth consent screen as an external app, and add your Google addresses as test
          users.
        </li>
        <li>
          Create an OAuth client ID of type Web application, with this authorised redirect URI:
          <CopyField label="Redirect URI" value={redirect} />
          {status.lanWarning && (
            <span className="text-muted-foreground mt-1.5 block text-xs">
              This is the localhost address, because Google won't accept {status.publicUrl}. You'll
              connect through an SSH tunnel, explained below.
            </span>
          )}
        </li>
        <li>
          Add the client ID and secret to Alfred's settings file, /etc/alfred/alfred.env:
          <CopyField
            label="Settings lines"
            multiline
            value={"GOOGLE_CLIENT_ID=paste-the-client-id\nGOOGLE_CLIENT_SECRET=paste-the-secret"}
          />
        </li>
        <li>
          Restart Alfred so it reads them:
          <CopyField label="Restart command" value="systemctl restart alfred" />
          <span className="text-muted-foreground mt-1.5 block text-xs">
            With Docker, the file is deploy/alfred.env, and docker compose up -d in that folder
            makes Alfred read it.
          </span>
        </li>
      </ol>
    </div>
  );
}

/** The first letter of what tells this account apart: its label, or its domain. */
export function monogramOf(account: Pick<GoogleAccountRecord, "email" | "label">): string {
  const domain = account.email.split("@")[1] ?? account.email;
  return (account.label?.trim() || domain).charAt(0).toUpperCase();
}

function Monogram({ account, color }: { account: GoogleAccountRecord; color: string }) {
  return (
    <span
      aria-hidden
      className="font-display flex size-10 shrink-0 items-center justify-center rounded-full text-xl font-medium"
      style={{ background: `color-mix(in oklab, ${color} 20%, transparent)`, color }}
    >
      {monogramOf(account)}
    </span>
  );
}

function LabelEditor({
  account,
  inputId,
  onDone,
}: {
  account: GoogleAccountRecord;
  inputId: string;
  onDone: () => void;
}) {
  const client = useQueryClient();
  const [value, setValue] = useState(account.label ?? "");
  const save = useMutation({
    mutationFn: (label: string | null) =>
      api<GoogleAccountRecord>(`/api/google/accounts/${account.id}`, jsonBody({ label }, "PATCH")),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.google });
      onDone();
    },
    onError: (error) => toast.error(error.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(value.trim() || null);
  };
  return (
    <form
      onSubmit={submit}
      data-escape-cancels
      onKeyDown={(e) => e.key === "Escape" && onDone()}
      className="mt-1.5 flex items-center gap-2"
    >
      <input
        // biome-ignore lint/a11y/noAutofocus: the editor opens because the owner asked to type.
        autoFocus
        id={inputId}
        value={value}
        maxLength={40}
        onChange={(e) => setValue(e.target.value)}
        aria-label={`Label for ${account.email}`}
        placeholder="Home, Work…"
        className="border-border focus-visible:border-ring bg-background/60 h-8 w-40 rounded-md border px-2 text-sm outline-none"
      />
      <Button type="submit" size="sm" disabled={save.isPending}>
        Save
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={onDone}>
        Cancel
      </Button>
    </form>
  );
}

function AccountRow({ account, index }: { account: GoogleAccountRecord; index: number }) {
  const client = useQueryClient();
  const tone = useAccountTone()(account.email);
  const [editing, setEditing] = useState(false);
  const optionsRef = useFocusOnClose<HTMLButtonElement>(editing);
  const labelId = useId();
  const [confirming, setConfirming] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: queryKeys.google });

  const makeDefault = useMutation({
    mutationFn: () =>
      api(`/api/google/accounts/${account.id}`, jsonBody({ isDefault: true }, "PATCH")),
    onSuccess: refresh,
    onError: (error) => toast.error(error.message),
  });
  const disconnect = useMutation({
    mutationFn: () => api(`/api/google/accounts/${account.id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(`Disconnected ${account.email}`);
      void refresh();
    },
    onError: (error) => toast.error(error.message),
  });

  const missing = [
    !account.scopes.includes(SCOPES.mail) && "mail",
    !account.scopes.includes(SCOPES.calendar) && "calendar",
    !account.scopes.includes(SCOPES.tasks) && "tasks",
    !account.scopes.includes(SCOPES.drive) && "Drive",
    !account.scopes.includes(SCOPES.contacts) && "contacts",
  ].filter(Boolean);
  const broken = account.status === "needs_reconnect";

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -12 }}
      transition={{ duration: 0.28, delay: index * 0.05, ease: EASE_OUT }}
      className="border-border/70 flex gap-3.5 border-b py-4 last:border-b-0"
    >
      <Monogram account={account} color={tone.color} />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-foreground truncate font-medium">
            {account.label || account.email}
          </span>
          {account.isDefault && (
            <span className="text-brass bg-brass/10 rounded-full px-2 text-xs leading-5">
              Default
            </span>
          )}
        </p>
        <p className="text-muted-foreground truncate text-sm">
          {account.label ? account.email : account.name}
        </p>
        {editing && (
          <LabelEditor account={account} inputId={labelId} onDone={() => setEditing(false)} />
        )}
        {broken && (
          <p className="text-rose mt-2 text-sm">
            Google stopped accepting Alfred's access to this account.{" "}
            <button
              type="button"
              className="text-foreground underline underline-offset-4"
              onClick={() => void connect(account.email)}
            >
              Reconnect it
            </button>
          </p>
        )}
        {!broken && missing.length > 0 && (
          <p className="text-muted-foreground mt-2 text-sm">
            Alfred can't use this account's {missing.join(" or ")}, because it wasn't given that
            permission when it was connected.{" "}
            <button
              type="button"
              className="text-foreground underline underline-offset-4"
              onClick={() => void connect(account.email)}
            >
              Reconnect and tick it
            </button>
          </p>
        )}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground size-8 pointer-coarse:size-10 shrink-0"
            ref={optionsRef}
            aria-label={`Options for ${account.email}`}
          >
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-48"
          // The menu hands focus back to its button as it closes; the label field keeps it instead.
          onCloseAutoFocus={(event) => {
            const field = document.getElementById(labelId);
            if (!field) return;
            event.preventDefault();
            field.focus();
          }}
        >
          {!account.isDefault && (
            <DropdownMenuItem onSelect={() => makeDefault.mutate()}>Make default</DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            {account.label ? "Change label" : "Add a label"}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void connect(account.email)}>
            Reconnect
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirming(true)}>
            Disconnect
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {account.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              Alfred stops using this account's mail, calendar, to-dos and files, and gives its
              access back to Google. Chats keep what they already showed. You can connect it again
              any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => disconnect.mutate()}>
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </motion.li>
  );
}

export function AccountsSettings() {
  const status = useGoogleStatus();
  const accounts = useGoogleAccounts();
  const list = accounts.data ?? [];
  const info = status.data;
  const blocked = Boolean(info?.configured && info.lanWarning && !info.viaTunnel);
  const canConnect = Boolean(info?.configured) && !blocked;

  return (
    <div>
      <PageHeading
        title="Accounts"
        more={
          <p>
            Sending, replying, changing events and deleting always wait for your OK first. Alfred
            never changes your files.
          </p>
        }
      >
        Whose mail, calendar, to-dos and files Alfred can read.
      </PageHeading>

      {status.isError && (
        <p className="text-rose mt-4 text-sm">
          Couldn't check Google's setup: {status.error.message}
        </p>
      )}
      {info && !info.configured && <SetupSteps status={info} />}
      {info?.lanWarning && (blocked || !info.configured) && <TunnelAdvice status={info} />}
      {info?.viaTunnel && info.lanWarning && (
        <p className="text-verdigris mt-4 text-sm">
          You're here through the tunnel, so Google can send you back after signing in.
        </p>
      )}

      <Section title={list.length ? "Google" : "No Google accounts yet"}>
        {accounts.isPending ? (
          <div className="bg-muted/40 mt-3 h-16 animate-pulse rounded-xl motion-reduce:animate-none" />
        ) : list.length ? (
          <ul className="mt-1">
            <AnimatePresence initial={false}>
              {list.map((account, i) => (
                <AccountRow key={account.id} account={account} index={i} />
              ))}
            </AnimatePresence>
          </ul>
        ) : (
          <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
            Connect an account to let Alfred find mail, draft replies and look for time in your
            calendar.
          </p>
        )}
        <Button
          className={cn("mt-4", !list.length && "mt-3")}
          disabled={!canConnect}
          onClick={() => void connect()}
        >
          <PlusIcon />
          {list.length ? "Connect another account" : "Connect a Google account"}
        </Button>
        {list.length > 1 && (
          <p className="text-muted-foreground mt-3 text-xs leading-relaxed">
            Searches look through every account. When Alfred writes or adds something and you
            haven't said which account, it uses the default.
          </p>
        )}
      </Section>
      <ICloudAccount />
    </div>
  );
}
