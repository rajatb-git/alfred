import type {
  McpApprovalMode,
  McpServerPatch,
  McpServerRecord,
  McpServerStatus,
  McpToolInfo,
  NewMcpServer,
} from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { HouseIcon, LoaderIcon, MoreHorizontalIcon, PlugIcon, PlusIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { serversKey, statusKey, useMcpServers, useMcpStatus } from "@/features/connections/queries";
import { HOME_TOOL_NAMES, humanise } from "@/features/tools/mcp/home";
import { api, jsonBody } from "@/lib/api";
import { cn } from "@/lib/utils";

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** Home Assistant's address as people know it, without the /api/mcp Alfred adds. */
export function shownAddress(server: Pick<McpServerRecord, "kind" | "url">): string {
  try {
    const url = new URL(server.url);
    if (server.kind === "home-assistant") return url.host;
    return `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return server.url;
  }
}

const MODES: Record<McpApprovalMode, { label: string; home: string; generic: string }> = {
  "ask-actions": {
    label: "When it matters",
    home: "Lights, music, lists and timers just happen. Locks, doors, the alarm, heating and scripts wait for your OK.",
    generic: "Tools that only look things up just run. Anything else waits for your OK.",
  },
  always: {
    label: "Every time",
    home: "Everything waits for your OK, even looking at the house.",
    generic: "Everything waits for your OK, even looking things up.",
  },
  never: {
    label: "Never",
    home: "Nothing waits, not even unlocking the front door.",
    generic: "Nothing waits for your OK.",
  },
};

const RULE_WORDS: Record<McpToolInfo["rule"], string> = {
  auto: "runs",
  ask: "asks",
  depends: "asks for locks and doors",
};

function useRefresh() {
  const client = useQueryClient();
  return (id?: string) => {
    void client.invalidateQueries({ queryKey: serversKey });
    if (id) void client.invalidateQueries({ queryKey: statusKey(id) });
  };
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-foreground/90 text-sm font-normal">
        {label}
      </Label>
      {children(id)}
      {hint && <p className="text-muted-foreground text-xs leading-relaxed">{hint}</p>}
    </div>
  );
}

/** Adding a Home Assistant: where to find each piece, then the two fields that matter. */
function HomeAssistantForm({ onDone }: { onDone: () => void }) {
  const [baseUrl, setBaseUrl] = useState("");
  const [token, setToken] = useState("");
  const [name, setName] = useState("");
  const create = useCreate(onDone);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({
      kind: "home-assistant",
      baseUrl,
      token,
      ...(name.trim() ? { name: name.trim() } : {}),
    });
  };
  return (
    <form onSubmit={submit} className="border-border bg-background/30 mt-4 rounded-xl border p-4">
      <p className="text-foreground text-sm font-medium">Connect Home Assistant</p>
      <ol className="text-foreground/90 mt-3 list-decimal space-y-2 ps-5 text-sm leading-relaxed">
        <li>
          In Home Assistant, open Settings, Devices &amp; services, Add integration, and add Model
          Context Protocol Server.
        </li>
        <li>
          Choose what Alfred may see and control under Settings, Voice assistants, Expose. It sees
          nothing else.
        </li>
        <li>Open your profile, then Security, and create a long-lived access token.</li>
      </ol>
      <div className="mt-4 space-y-3.5">
        <Field label="Address" hint="The one you open Home Assistant at, with its port.">
          {(id) => (
            <Input
              id={id}
              required
              autoFocus
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="http://homeassistant.local:8123"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
        <Field label="Long-lived access token" hint="Alfred keeps it encrypted on this server.">
          {(id) => (
            <Input
              id={id}
              required
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
        <Field label="Name" hint="What you call the place. Leave it empty for Home.">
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
      <FormButtons busy={create.isPending} label="Connect" onCancel={onDone} />
    </form>
  );
}

/** Adding any other MCP server reached over HTTP. */
function GenericForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const create = useCreate(onDone);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({
      kind: "generic",
      name: name.trim(),
      url,
      ...(token.trim() ? { token: token.trim() } : {}),
    });
  };
  return (
    <form onSubmit={submit} className="border-border bg-background/30 mt-4 rounded-xl border p-4">
      <p className="text-foreground text-sm font-medium">Connect an MCP server</p>
      <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
        Any server that speaks MCP over HTTP. Alfred lists its tools and asks before running ones
        that change things.
      </p>
      <div className="mt-4 space-y-3.5">
        <Field label="Name">
          {(id) => (
            <Input
              id={id}
              required
              autoFocus
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
              placeholder="Notes, Printer, Files…"
            />
          )}
        </Field>
        <Field label="Address" hint="The server's MCP endpoint, often ending in /mcp.">
          {(id) => (
            <Input
              id={id}
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="http://192.168.1.30:8000/mcp"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
        <Field label="Token" hint="Optional. Sent as a bearer token with each request.">
          {(id) => (
            <Input
              id={id}
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
      </div>
      <FormButtons busy={create.isPending} label="Connect" onCancel={onDone} />
    </form>
  );
}

function FormButtons({
  busy,
  label,
  onCancel,
}: {
  busy: boolean;
  label: string;
  onCancel: () => void;
}) {
  return (
    <div className="mt-4 flex items-center gap-2">
      <Button type="submit" disabled={busy}>
        {busy && <LoaderIcon className="animate-spin motion-reduce:animate-none" />}
        {busy ? "Connecting" : label}
      </Button>
      <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
        Cancel
      </Button>
    </div>
  );
}

function useCreate(onDone: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: NewMcpServer) =>
      api<{ server: McpServerRecord; status: McpServerStatus }>(
        "/api/mcp/servers",
        jsonBody(input),
      ),
    onSuccess: ({ server, status }) => {
      client.setQueryData(statusKey(server.id), status);
      void client.invalidateQueries({ queryKey: serversKey });
      if (status.ok) toast.success(`Connected to ${server.name}`);
      else
        toast.error(`Saved ${server.name}, but Alfred couldn't connect yet.`, { duration: 6000 });
      onDone();
    },
    onError: (error) => toast.error(error.message),
  });
}

/** Changing the name, address or token of a saved server. */
function EditForm({ server, onDone }: { server: McpServerRecord; onDone: () => void }) {
  const refresh = useRefresh();
  const home = server.kind === "home-assistant";
  const [name, setName] = useState(server.name);
  const [url, setUrl] = useState(home ? new URL(server.url).origin : server.url);
  const [token, setToken] = useState("");
  const save = useMutation({
    mutationFn: (patch: McpServerPatch) =>
      api<McpServerRecord>(`/api/mcp/servers/${server.id}`, jsonBody(patch, "PATCH")),
    onSuccess: () => {
      refresh(server.id);
      onDone();
    },
    onError: (error) => toast.error(error.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({
      name: name.trim(),
      url,
      ...(token.trim() ? { token: token.trim() } : {}),
    });
  };
  return (
    <form onSubmit={submit} className="mt-3 space-y-3">
      <Field label="Name">
        {(id) => (
          <Input
            id={id}
            required
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Field>
      <Field label="Address">
        {(id) => (
          <Input
            id={id}
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            inputMode="url"
            spellCheck={false}
          />
        )}
      </Field>
      <Field
        label={home ? "New long-lived access token" : "New token"}
        hint={server.hasToken ? "Leave it empty to keep the saved one." : undefined}
      >
        {(id) => (
          <Input
            id={id}
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        )}
      </Field>
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={save.isPending}>
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Whether Alfred got through, in one line. */
function StatusLine({
  server,
  status,
  onFix,
}: {
  server: McpServerRecord;
  status: ReturnType<typeof useMcpStatus>;
  onFix: () => void;
}) {
  if (!server.enabled) {
    return <p className="text-muted-foreground mt-1.5 text-sm">Off. Alfred won't use it.</p>;
  }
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
          {result?.error ?? status.error?.message ?? "Alfred couldn't connect."}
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
            {server.kind === "home-assistant" ? "Change the address or token" : "Edit"}
          </button>
        </div>
      </div>
    );
  }
  return (
    <p className="text-muted-foreground mt-1.5 flex items-center gap-2 text-sm">
      <motion.span
        aria-hidden
        initial={{ scale: 0.4, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="bg-verdigris size-1.5 rounded-full"
        style={{ boxShadow: "0 0 6px var(--verdigris)" }}
      />
      Connected, {result.tools.length === 1 ? "1 tool" : `${result.tools.length} tools`}
    </p>
  );
}

/** Each tool, what it does by default, and a choice to change that. */
function ToolList({ server, tools }: { server: McpServerRecord; tools: McpToolInfo[] }) {
  const refresh = useRefresh();
  const save = useMutation({
    mutationFn: (toolOverrides: McpServerRecord["toolOverrides"]) =>
      api(`/api/mcp/servers/${server.id}`, jsonBody({ toolOverrides }, "PATCH")),
    onSuccess: () => refresh(),
    onError: (error) => toast.error(error.message),
  });
  const choose = (tool: string, value: string) => {
    const next = { ...server.toolOverrides };
    if (value === "default") delete next[tool];
    else next[tool] = value as "ask" | "auto";
    save.mutate(next);
  };
  return (
    <ul className="divide-border/60 mt-2 divide-y">
      {tools.map((tool) => {
        const override = server.toolOverrides[tool.name];
        return (
          <li key={tool.name} className="flex items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-foreground truncate text-sm" title={tool.name}>
                {(server.kind === "home-assistant" && HOME_TOOL_NAMES[tool.name]) ||
                  tool.title ||
                  humanise(tool.name)}
              </p>
              {tool.description && (
                <p className="text-muted-foreground truncate text-xs" title={tool.description}>
                  {tool.description}
                </p>
              )}
            </div>
            <Select value={override ?? "default"} onValueChange={(v) => choose(tool.name, v)}>
              <SelectTrigger
                size="sm"
                className="w-40 shrink-0 text-xs"
                aria-label={`When ${tool.name} asks first`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="default">Usually {RULE_WORDS[tool.rule]}</SelectItem>
                <SelectItem value="ask">Always asks</SelectItem>
                <SelectItem value="auto">Never asks</SelectItem>
              </SelectContent>
            </Select>
          </li>
        );
      })}
    </ul>
  );
}

function ServerRow({ server, index }: { server: McpServerRecord; index: number }) {
  const refresh = useRefresh();
  const status = useMcpStatus(server);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const home = server.kind === "home-assistant";
  const tools = status.data?.ok ? status.data.tools : [];
  const patch = useMutation({
    mutationFn: (body: McpServerPatch) =>
      api<McpServerRecord>(`/api/mcp/servers/${server.id}`, jsonBody(body, "PATCH")),
    onSuccess: (_data, body) => refresh(body.enabled === undefined ? undefined : server.id),
    onError: (error) => toast.error(error.message),
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/mcp/servers/${server.id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(`Removed ${server.name}`);
      refresh();
    },
    onError: (error) => toast.error(error.message),
  });
  const mode = MODES[server.approval];

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -12 }}
      transition={{ duration: 0.28, delay: index * 0.05, ease: EASE_OUT }}
      className="border-border/70 border-b py-4 last:border-b-0"
      aria-label={server.name}
    >
      <div className="flex gap-3.5">
        <span
          aria-hidden
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-full transition-colors [&_svg]:size-5",
            server.enabled ? "bg-brass/15 text-brass" : "bg-muted/50 text-muted-foreground",
          )}
        >
          {home ? <HouseIcon /> : <PlugIcon />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-baseline gap-2">
            <span className="text-foreground truncate font-medium">{server.name}</span>
            <span className="text-muted-foreground shrink-0 text-xs">
              {home ? "Home Assistant" : "MCP server"}
            </span>
          </p>
          <p className="text-muted-foreground truncate text-sm">{shownAddress(server)}</p>
          {editing ? (
            <EditForm server={server} onDone={() => setEditing(false)} />
          ) : (
            <StatusLine server={server} status={status} onFix={() => setEditing(true)} />
          )}
        </div>
        <div className="flex shrink-0 items-start gap-1 pt-1">
          <Switch
            checked={server.enabled}
            onCheckedChange={(enabled) => patch.mutate({ enabled })}
            aria-label={server.enabled ? `Turn ${server.name} off` : `Turn ${server.name} on`}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground -mt-1.5 size-8"
                aria-label={`Options for ${server.name}`}
              >
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onSelect={() => void status.refetch()} disabled={!server.enabled}>
                Test again
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setEditing(true)}>Edit</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setConfirming(true)}>
                Remove
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {server.enabled && (
        <div className="mt-4 ms-13.5 space-y-3">
          <div>
            <p className="text-foreground/90 text-sm" id={`${server.id}-mode`}>
              Ask before acting
            </p>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={server.approval}
              onValueChange={(value) =>
                value && patch.mutate({ approval: value as McpApprovalMode })
              }
              aria-labelledby={`${server.id}-mode`}
              className="mt-1.5"
            >
              {(Object.keys(MODES) as McpApprovalMode[]).map((key) => (
                <ToggleGroupItem
                  key={key}
                  value={key}
                  className="data-[state=on]:bg-brass/15 data-[state=on]:text-foreground text-xs"
                >
                  {MODES[key].label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <p
              className={cn(
                "mt-1.5 text-xs leading-relaxed",
                server.approval === "never" ? "text-rose" : "text-muted-foreground",
              )}
            >
              {home ? mode.home : mode.generic}
            </p>
          </div>
          {tools.length > 0 && (
            <div>
              <button
                type="button"
                aria-expanded={toolsOpen}
                onClick={() => setToolsOpen((open) => !open)}
                className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
              >
                {toolsOpen ? "Hide the tools" : `Choose tool by tool (${tools.length})`}
              </button>
              <AnimatePresence initial={false}>
                {toolsOpen && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.24, ease: EASE_OUT }}
                    className="overflow-hidden"
                  >
                    <ToolList server={server} tools={tools} />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </div>
      )}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {server.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Alfred stops using it and forgets its token. Chats keep what they already showed. You
              can connect it again any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </motion.li>
  );
}

export function ConnectionsSettings() {
  const servers = useMcpServers();
  const list = servers.data ?? [];
  const [adding, setAdding] = useState<"home" | "generic" | null>(null);
  const hasHome = list.some((s) => s.kind === "home-assistant");

  return (
    <div>
      <h2 className="font-display text-foreground text-[1.75rem] leading-tight font-medium">
        Connections
      </h2>
      <p className="text-muted-foreground mt-1.5 max-w-prose text-sm leading-relaxed">
        Let Alfred see and run your home through Home Assistant, and use tools from other MCP
        servers. You choose what waits for your OK.
      </p>

      {servers.isError && (
        <p className="text-rose mt-4 text-sm">Couldn't load connections: {servers.error.message}</p>
      )}

      <section className="mt-7">
        {!list.length && !servers.isPending && (
          <h3 className="text-foreground text-sm font-semibold">Nothing connected yet</h3>
        )}
        {servers.isPending ? (
          <div className="bg-muted/40 mt-3 h-16 animate-pulse rounded-xl motion-reduce:animate-none" />
        ) : list.length ? (
          <ul className="mt-1">
            <AnimatePresence initial={false}>
              {list.map((server, i) => (
                <ServerRow key={server.id} server={server} index={i} />
              ))}
            </AnimatePresence>
          </ul>
        ) : (
          <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
            With Home Assistant connected, you can ask Alfred whether the back door is shut, turn
            the lamps on, or add milk to the shopping list.
          </p>
        )}

        <AnimatePresence mode="wait" initial={false}>
          {adding ? (
            <motion.div
              key={adding}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.22, ease: EASE_OUT }}
            >
              {adding === "home" ? (
                <HomeAssistantForm onDone={() => setAdding(null)} />
              ) : (
                <GenericForm onDone={() => setAdding(null)} />
              )}
            </motion.div>
          ) : (
            <motion.div
              key="buttons"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="mt-4 flex flex-wrap gap-2"
            >
              <Button onClick={() => setAdding("home")} variant={hasHome ? "outline" : "default"}>
                <HouseIcon />
                {hasHome ? "Connect another Home Assistant" : "Connect Home Assistant"}
              </Button>
              <Button variant="ghost" onClick={() => setAdding("generic")}>
                <PlusIcon />
                Another MCP server
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </section>
    </div>
  );
}
