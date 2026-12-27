import type {
  NotificationLogEntry,
  NotificationSettingsRecord,
  NotificationSource,
  NotificationsResponse,
} from "@alfred/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { usePush } from "@/features/notifications/push";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { Field, FormButtons, PageHeading, Section } from "./parts";

type SourceDraft = Omit<NotificationSource, "id"> & { id?: string };
type SettingsInput = Omit<NotificationSettingsRecord, "hasPassword" | "sources"> & {
  password?: string;
  sources: SourceDraft[];
};

const RULES_HINT =
  "Tell Alfred what matters, for example: wake me for people at the doors at night; ignore cars and animals.";

const PRESETS: Record<"frigate" | "portfolio" | "other", SourceDraft> = {
  frigate: {
    name: "Frigate",
    topic: "frigate/reviews",
    kind: "frigate",
    rules: "",
    homeAssistant: false,
  },
  portfolio: {
    name: "Portfolio Dashboard",
    topic: "portfolio-dashboard/#",
    kind: "plain",
    rules: "",
    homeAssistant: false,
  },
  other: { name: "", topic: "", kind: "plain", rules: "", homeAssistant: false },
};

const ACTION_WORDS: Record<NotificationLogEntry["action"], string> = {
  dropped: "Dropped",
  sent: "Sent",
  rewritten: "Rewritten",
  "not-sent": "Not sent",
};

const when = (iso: string) =>
  new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));

function useNotifications() {
  return useQuery({
    queryKey: queryKeys.notifications,
    queryFn: () => api<NotificationsResponse>("/api/notifications"),
    // The status line follows the broker while the page is open.
    refetchInterval: 10_000,
  });
}

/** Saves the whole settings: the broker form and the sources both go through here. */
function useSaveNotifications() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: SettingsInput) =>
      api<NotificationsResponse>("/api/notifications", jsonBody(input, "PUT")),
    onSuccess: (data) => client.setQueryData(queryKeys.notifications, data),
    onError: (error) => toast.error(error.message),
  });
}

const inputOf = (settings: NotificationSettingsRecord): SettingsInput => ({
  brokerUrl: settings.brokerUrl,
  username: settings.username,
  sources: settings.sources,
  phone: settings.phone,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
});

function ThisDevice() {
  const { state, turnOn, turnOff } = usePush();
  const [busy, setBusy] = useState(false);
  const switchId = useId();
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    await api("/api/push/test", { method: "POST" });
    toast.success("Sent. It should show on this device in a moment.");
  };

  return (
    <Section title="This device">
      {state === "unsupported" ? (
        <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
          This browser can't get notifications here. Browsers only allow them when Alfred is opened
          at an https:// address.
        </p>
      ) : state === "blocked" ? (
        <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
          Notifications are blocked for Alfred in this browser. Allow them in the site's settings
          (the icon beside the address), then come back.
        </p>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <label htmlFor={switchId} className="flex items-center gap-2.5 text-sm">
            <Switch
              id={switchId}
              checked={state === "on"}
              disabled={busy || state === "checking"}
              onCheckedChange={(on) => void run(on ? turnOn : turnOff)}
            />
            Get notifications on this device
          </label>
          {state === "on" && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(test)}>
              Send a test
            </Button>
          )}
        </div>
      )}
      <p className="text-muted-foreground mt-2 max-w-prose text-xs leading-relaxed">
        On an Android phone, open Alfred in Chrome and add it to the home screen, then turn this on
        there. A tap on a notification opens what it's about.
      </p>
    </Section>
  );
}

function BrokerForm({
  settings,
  onDone,
}: {
  settings: NotificationSettingsRecord | null;
  onDone: () => void;
}) {
  const save = useSaveNotifications();
  const [brokerUrl, setBrokerUrl] = useState(settings?.brokerUrl ?? "");
  const [username, setUsername] = useState(settings?.username ?? "");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState(settings?.phone ?? "");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const base = settings
      ? inputOf(settings)
      : { sources: [], timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
    save.mutate(
      { ...base, brokerUrl, username, phone, ...(password ? { password } : {}) },
      { onSuccess: onDone },
    );
  };
  return (
    <form
      onSubmit={submit}
      data-escape-cancels
      onKeyDown={(e) => e.key === "Escape" && onDone()}
      className="border-border bg-background/30 mt-4 rounded-xl border p-4"
    >
      <div className="space-y-3.5">
        <Field
          label="Broker address"
          hint="Home Assistant's Mosquitto add-on listens at mqtt://, your Home Assistant's address, and port 1883."
        >
          {(id) => (
            <Input
              id={id}
              required
              autoFocus
              value={brokerUrl}
              onChange={(e) => setBrokerUrl(e.target.value)}
              placeholder="mqtt://homeassistant.local:1883"
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
        <Field label="User name">
          {(id) => (
            <Input
              id={id}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
        <Field
          label="Password"
          hint={settings?.hasPassword ? "Leave it empty to keep the saved one." : undefined}
        >
          {(id) => (
            <Input
              id={id}
              type="password"
              value={password}
              placeholder={settings?.hasPassword ? "Saved" : ""}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="off"
            />
          )}
        </Field>
        <Field
          label="Home Assistant phone"
          hint="For sources that also go through Home Assistant: a notify service such as mobile_app_pixel. Leave it empty to use the only phone with the Home Assistant app."
        >
          {(id) => (
            <Input
              id={id}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="mobile_app_…"
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
      </div>
      <FormButtons busy={save.isPending} label="Save" onCancel={onDone} />
    </form>
  );
}

function SourceForm({
  draft,
  onSave,
  onDone,
  busy,
}: {
  draft: SourceDraft;
  onSave: (source: SourceDraft) => void;
  onDone: () => void;
  busy: boolean;
}) {
  const [source, setSource] = useState(draft);
  const switchId = useId();
  const set = (change: Partial<SourceDraft>) => setSource((s) => ({ ...s, ...change }));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(source);
      }}
      data-escape-cancels
      onKeyDown={(e) => e.key === "Escape" && onDone()}
      className="border-border bg-background/30 mt-3 rounded-xl border p-4"
    >
      <div className="space-y-3.5">
        <Field label="Name">
          {(id) => (
            <Input
              id={id}
              required
              autoFocus
              value={source.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          )}
        </Field>
        <Field
          label="Topic"
          hint="+ stands for one level and # at the end for everything below, as portfolio-dashboard/#."
        >
          {(id) => (
            <Input
              id={id}
              required
              value={source.topic}
              onChange={(e) => set({ topic: e.target.value })}
              placeholder="frigate/reviews"
              spellCheck={false}
            />
          )}
        </Field>
        <Field label="What it sends">
          {(id) => (
            <select
              id={id}
              value={source.kind}
              onChange={(e) => set({ kind: e.target.value as SourceDraft["kind"] })}
              className="border-input bg-background/60 h-9 w-full rounded-md border px-2 text-sm"
            >
              <option value="frigate">Frigate reviews</option>
              <option value="plain">Other messages</option>
            </select>
          )}
        </Field>
        <Field label="Rules">
          {(id) => (
            <Textarea
              id={id}
              rows={3}
              value={source.rules}
              onChange={(e) => set({ rules: e.target.value })}
              placeholder={RULES_HINT}
            />
          )}
        </Field>
        <label htmlFor={switchId} className="flex items-center gap-2.5 text-sm">
          <Switch
            id={switchId}
            checked={source.homeAssistant}
            onCheckedChange={(on) => set({ homeAssistant: on })}
          />
          Also send through Home Assistant's app
        </label>
      </div>
      <div className="mt-4 flex items-center gap-2">
        <Button type="submit" disabled={busy}>
          Save source
        </Button>
        <Button type="button" variant="ghost" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Sources({ settings }: { settings: NotificationSettingsRecord }) {
  const save = useSaveNotifications();
  // The source being edited: its index, or "new" with a preset.
  const [editing, setEditing] = useState<{ index: number | "new"; draft: SourceDraft } | null>(
    null,
  );
  const saveSources = (sources: SourceDraft[], done?: string) =>
    save.mutate(
      { ...inputOf(settings), sources },
      {
        onSuccess: () => {
          setEditing(null);
          if (done) toast.success(done);
        },
      },
    );

  return (
    <Section title="What Alfred listens to">
      {settings.sources.length === 0 && !editing && (
        <p className="text-muted-foreground mt-1 text-sm">
          Nothing yet. Add Frigate, the Portfolio Dashboard or another topic.
        </p>
      )}
      <ul className="mt-1">
        {settings.sources.map((source, index) =>
          editing?.index === index ? (
            <li key={source.id}>
              <SourceForm
                draft={editing.draft}
                busy={save.isPending}
                onDone={() => setEditing(null)}
                onSave={(changed) =>
                  saveSources(settings.sources.map((s, i) => (i === index ? changed : s)))
                }
              />
            </li>
          ) : (
            <li
              key={source.id}
              className="border-border/70 flex items-start gap-3 border-b py-3 last:border-b-0"
            >
              <div className="min-w-0 flex-1">
                <p className="text-foreground text-sm font-medium">{source.name}</p>
                <p className="text-muted-foreground font-mono text-xs">{source.topic}</p>
                <p className="text-muted-foreground mt-1 text-sm">
                  {source.rules || "No rules: Alfred uses its own judgement."}
                </p>
                {source.homeAssistant && (
                  <p className="text-muted-foreground mt-0.5 text-xs">
                    Also goes through Home Assistant
                  </p>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Edit ${source.name}`}
                onClick={() => setEditing({ index, draft: source })}
              >
                Edit
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                aria-label={`Remove ${source.name}`}
                onClick={() =>
                  saveSources(
                    settings.sources.filter((_, i) => i !== index),
                    `Alfred stopped listening to ${source.name}`,
                  )
                }
              >
                Remove
              </Button>
            </li>
          ),
        )}
      </ul>
      {editing?.index === "new" ? (
        <SourceForm
          draft={editing.draft}
          busy={save.isPending}
          onDone={() => setEditing(null)}
          onSave={(source) => saveSources([...settings.sources, source])}
        />
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {!settings.sources.some((s) => s.kind === "frigate") && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditing({ index: "new", draft: PRESETS.frigate })}
            >
              Add Frigate
            </Button>
          )}
          {!settings.sources.some((s) => s.topic === PRESETS.portfolio.topic) && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditing({ index: "new", draft: PRESETS.portfolio })}
            >
              Add Portfolio Dashboard
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setEditing({ index: "new", draft: PRESETS.other })}
          >
            Add another topic
          </Button>
        </div>
      )}
      <p className="text-muted-foreground mt-4 max-w-prose text-xs leading-relaxed">
        Turn off the Home Assistant automations that sent these to your phone, or they'll arrive
        twice.
      </p>
    </Section>
  );
}

function TryIt({ sources }: { sources: NotificationSource[] }) {
  const client = useQueryClient();
  const [sourceId, setSourceId] = useState(sources[0]?.id ?? "");
  const [payload, setPayload] = useState("");
  const tryIt = useMutation({
    mutationFn: () =>
      api<NotificationLogEntry>("/api/notifications/test", jsonBody({ sourceId, payload })),
    onSuccess: (entry) => {
      void client.invalidateQueries({ queryKey: [...queryKeys.notifications, "log"] });
      toast(`${ACTION_WORDS[entry.action]}: ${entry.reason}`);
    },
    onError: (error) => toast.error(error.message),
  });
  if (!sources.length) return null;
  return (
    <Section title="Try a message">
      <form
        className="mt-2 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          tryIt.mutate();
        }}
      >
        <Field label="Source">
          {(id) => (
            <select
              id={id}
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
              className="border-input bg-background/60 h-9 w-full rounded-md border px-2 text-sm"
            >
              {sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field
          label="Message"
          hint="Paste one as the source would send it. Alfred decides and sends it for real."
        >
          {(id) => (
            <Textarea
              id={id}
              rows={4}
              required
              value={payload}
              onChange={(e) => setPayload(e.target.value)}
              className="font-mono text-xs"
              spellCheck={false}
            />
          )}
        </Field>
        <Button type="submit" disabled={tryIt.isPending || !sourceId}>
          {tryIt.isPending ? "Deciding" : "Try it"}
        </Button>
      </form>
    </Section>
  );
}

function Log() {
  const { data: log = [] } = useQuery({
    queryKey: [...queryKeys.notifications, "log"],
    queryFn: () => api<NotificationLogEntry[]>("/api/notifications/log"),
    refetchInterval: 15_000,
  });
  return (
    <Section title="What came in">
      {log.length === 0 ? (
        <p className="text-muted-foreground mt-1 text-sm">
          Nothing yet. Each notification shows here with what Alfred did and why.
        </p>
      ) : (
        <ol className="mt-1" aria-label="Notifications received">
          {log.map((entry) => (
            <li key={entry.id} className="border-border/70 border-b py-3 text-sm last:border-b-0">
              <p className="flex flex-wrap items-baseline gap-x-2">
                <span
                  className={cn(
                    "rounded-full px-2 text-xs leading-5",
                    entry.action === "dropped" && "bg-muted text-muted-foreground",
                    (entry.action === "sent" || entry.action === "rewritten") &&
                      "bg-verdigris/10 text-verdigris",
                    entry.action === "not-sent" && "bg-rose/10 text-rose",
                  )}
                >
                  {ACTION_WORDS[entry.action]}
                </span>
                <span className="text-foreground font-medium">
                  {entry.title || entry.message.slice(0, 80)}
                </span>
                <span className="text-muted-foreground text-xs">
                  {entry.sourceName}, {when(entry.receivedAt)}
                </span>
              </p>
              {entry.title && entry.message && (
                <p className="text-muted-foreground mt-0.5">{entry.message}</p>
              )}
              {entry.action === "rewritten" && (
                <p className="text-foreground/90 mt-1">
                  Sent as: {entry.sentTitle}
                  {entry.sentMessage ? `. ${entry.sentMessage}` : ""}
                </p>
              )}
              <p className="text-muted-foreground mt-1 text-xs">
                {entry.reason}
                {entry.delivered ? ` Went to ${entry.delivered}.` : ""}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

export function NotificationsSettings() {
  const { data, isPending } = useNotifications();
  const [editingBroker, setEditingBroker] = useState(false);
  const settings = data?.settings ?? null;
  const status = data?.status;

  return (
    <div>
      <PageHeading
        title="Notifications"
        more={
          <p>
            Alfred sends its notifications to this app. It can also listen to Frigate, the Portfolio
            Dashboard or anything else on your MQTT broker, and pass on only what matters.
          </p>
        }
      >
        What reaches your phone.
      </PageHeading>

      <ThisDevice />

      <Section title="MQTT broker">
        {isPending ? (
          <div className="bg-muted/40 mt-3 h-12 animate-pulse rounded-xl motion-reduce:animate-none" />
        ) : editingBroker || !settings ? (
          editingBroker ? (
            <BrokerForm settings={settings} onDone={() => setEditingBroker(false)} />
          ) : (
            <div className="mt-2">
              <p className="text-muted-foreground mb-3 text-sm">
                Not set up. Alfred needs the broker Frigate and the Portfolio Dashboard publish to.
              </p>
              <Button variant="outline" size="sm" onClick={() => setEditingBroker(true)}>
                Set up the broker
              </Button>
            </div>
          )
        ) : (
          <div className="mt-2 flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-foreground font-mono text-sm">{settings.brokerUrl}</p>
              <p
                role="status"
                className={cn(
                  "mt-0.5 text-sm",
                  status?.connected ? "text-verdigris" : "text-muted-foreground",
                )}
              >
                {status?.connected ? "Connected, and listening" : (status?.error ?? "Connecting…")}
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setEditingBroker(true)}>
              Change
            </Button>
          </div>
        )}
      </Section>

      {settings && (
        <>
          <Sources settings={settings} />
          <TryIt key={settings.sources.map((s) => s.id).join()} sources={settings.sources} />
          <Log />
        </>
      )}
    </div>
  );
}
