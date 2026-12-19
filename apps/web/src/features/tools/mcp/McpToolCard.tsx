import type { McpServerStatus } from "@alfred/shared";
import type { ToolCallMessagePartComponent, ToolCallMessagePartProps } from "@assistant-ui/react";
import {
  BlindsIcon,
  BotIcon,
  CircleDotIcon,
  ClockIcon,
  DoorClosedIcon,
  DoorOpenIcon,
  FanIcon,
  GaugeIcon,
  HouseIcon,
  LightbulbIcon,
  ListTodoIcon,
  LockIcon,
  LockOpenIcon,
  PlugIcon,
  PowerIcon,
  ScrollTextIcon,
  SparklesIcon,
  SpeakerIcon,
  ThermometerIcon,
  TimerIcon,
  WarehouseIcon,
  XCircleIcon,
} from "lucide-react";
import { motion } from "motion/react";
import { type ReactNode, useState } from "react";
import { ToolFallback } from "@/components/assistant-ui/elements/tool-fallback.aui";
import { statusKey, useMcpServer } from "@/features/connections/queries";
import {
  ActionCard,
  ApprovalBar,
  Done,
  Failed,
  Skipped,
  stateOf,
} from "@/features/tools/google/parts";
import { Reveal, ToolRow } from "@/features/tools/web/parts";
import { queryClient } from "@/lib/query";
import { cn } from "@/lib/utils";
import {
  byArea,
  describeAction,
  type HomeEntity,
  humanise,
  isActive,
  isMcpToolName,
  isWarning,
  looksLikeHomeAssistant,
  parseIntentResult,
  parseLiveContext,
  parseMcpToolName,
  parseToolResult,
  resultText,
  stateLabel,
  targetOf,
} from "./home";

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

type Args = Record<string, unknown>;
type Props = ToolCallMessagePartProps<Args, unknown>;

/** The icon for a Home Assistant domain, matched to its state where that changes the picture. */
function domainIcon(domain: string, state?: string, name?: string): ReactNode {
  switch (domain) {
    case "light":
      return <LightbulbIcon />;
    case "switch":
    case "input_boolean":
      return <PowerIcon />;
    case "fan":
      return <FanIcon />;
    case "media_player":
      return <SpeakerIcon />;
    case "climate":
    case "water_heater":
      return <ThermometerIcon />;
    case "lock":
      return state === "unlocked" ? <LockOpenIcon /> : <LockIcon />;
    case "cover":
      return /garage/i.test(name ?? "") ? <WarehouseIcon /> : <BlindsIcon />;
    case "binary_sensor":
      return state === "on" ? <DoorOpenIcon /> : <DoorClosedIcon />;
    case "sensor":
      return /temp/i.test(name ?? "") ? <ThermometerIcon /> : <GaugeIcon />;
    case "todo":
      return <ListTodoIcon />;
    case "timer":
      return <TimerIcon />;
    case "scene":
    case "script":
      return <SparklesIcon />;
    case "vacuum":
      return <BotIcon />;
    default:
      return <CircleDotIcon />;
  }
}

/** The domain a call is about: what it names, what it says, or what its tool implies. */
function domainOfCall(tool: string, args: Args, ids: (string | undefined)[] = []): string {
  const fromId = ids.find((id) => id?.includes("."))?.split(".")[0];
  if (fromId) return fromId;
  const listed = Array.isArray(args.domain) ? (args.domain[0] as string | undefined) : undefined;
  if (listed) return listed;
  if (tool === "HassLightSet") return "light";
  if (tool.startsWith("HassMedia") || tool.startsWith("HassSetVolume")) return "media_player";
  if (tool.startsWith("HassClimate")) return "climate";
  if (tool === "HassSetPosition") return "cover";
  if (tool.includes("List") || tool.startsWith("todo")) return "todo";
  if (tool.includes("Timer")) return "timer";
  return tool.startsWith("Hass") ? "" : "script";
}

/** Why a Home Assistant action waits for the owner, said once under it. */
function whyItAsks(domain: string): string | undefined {
  switch (domain) {
    case "lock":
      return "Locks always wait for your OK.";
    case "cover":
    case "valve":
      return "Doors, gates and blinds wait for your OK.";
    case "climate":
    case "water_heater":
      return "Heating changes wait for your OK.";
    case "alarm_control_panel":
      return "The alarm always waits for your OK.";
    case "script":
      return "Scripts can do anything, so they wait for your OK.";
    default:
      return undefined;
  }
}

/** What the server said a tool does, from its last check in Settings. */
function toolDescription(serverId: string, tool: string): string | undefined {
  const status = queryClient.getQueryData<McpServerStatus>(statusKey(serverId));
  return status?.tools.find((t) => t.name === tool)?.description;
}

/** A device as a chip: lit when it's on, rose when it needs a look. */
function EntityChip({ entity, index }: { entity: HomeEntity; index: number }) {
  const active = isActive(entity);
  const warning = isWarning(entity);
  return (
    <motion.li
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, delay: Math.min(index, 12) * 0.025, ease: EASE_OUT }}
      className={cn(
        "flex min-w-0 items-center gap-2 rounded-xl border px-2.5 py-1.5 text-sm",
        warning
          ? "border-rose/40 bg-rose/10"
          : active
            ? "border-brass/35 bg-brass/10"
            : "border-border/70 bg-background/20",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex size-4 shrink-0 items-center justify-center [&_svg]:size-4",
          warning ? "text-rose" : active ? "text-brass" : "text-muted-foreground/70",
        )}
        style={active && !warning ? { filter: "drop-shadow(0 0 5px var(--brass))" } : undefined}
      >
        {domainIcon(entity.domain, entity.state, entity.name)}
      </span>
      <span className="text-foreground min-w-0 flex-1 truncate">{entity.name}</span>
      <span
        className={cn(
          "shrink-0 text-xs tabular-nums",
          warning ? "text-rose" : "text-muted-foreground",
        )}
      >
        {stateLabel(entity)}
      </span>
    </motion.li>
  );
}

const AREAS_SHOWN = 4;

/** GetLiveContext: the house at a glance, room by room. */
function HomeOverview({ props, serverName }: { props: Props; serverName: string }) {
  const [all, setAll] = useState(false);
  const out = resultText(props.result);
  if (!out) {
    const stopped = props.status.type === "incomplete";
    return (
      <div className="my-1">
        <ToolRow icon={<HouseIcon />} busy={!stopped} open={false} onToggle={() => {}} disabled>
          {stopped ? "Stopped looking around the house" : "Looking around the house"}
        </ToolRow>
      </div>
    );
  }
  if (out.isError) {
    return (
      <div className="my-1">
        <ToolRow icon={<HouseIcon />} open={false} onToggle={() => {}} disabled>
          <span className="text-rose">Couldn't see the house: {out.text}</span>
        </ToolRow>
      </div>
    );
  }
  const overview = parseToolResult(out.text);
  const entities = parseLiveContext(typeof overview === "string" ? overview : "");
  const areas = byArea(entities);
  const shown = all ? areas : areas.slice(0, AREAS_SHOWN);
  const warnings = entities.filter(isWarning);
  return (
    <motion.section
      aria-label={`${serverName} right now`}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.32, ease: EASE_OUT }}
      className="glass-strong border-glass-border my-2 rounded-2xl border px-4 pt-3.5 pb-4 sm:px-5"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <HouseIcon className="text-brass size-3.5" />
        {serverName} right now
        <span className="ms-auto tabular-nums">
          {entities.length === 1 ? "1 device" : `${entities.length} devices`}
        </span>
      </p>
      {warnings.length > 0 && (
        <p className="text-rose mt-2 text-sm">
          {warnings.map((e) => `${e.name} is ${stateLabel(e).toLowerCase()}`).join(", ")}.
        </p>
      )}
      {entities.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-sm">
          Home Assistant didn't share any devices. In Home Assistant, choose which ones Assist can
          use under Settings, Voice assistants, Expose.
        </p>
      ) : (
        <div className="mt-3 space-y-3.5">
          {shown.map((group) => (
            <div key={group.area}>
              <h4 className="text-muted-foreground mb-1.5 text-xs">{group.area}</h4>
              <ul className="grid gap-1.5 sm:grid-cols-2">
                {group.entities.map((entity, i) => (
                  <EntityChip key={`${entity.domain}:${entity.name}`} entity={entity} index={i} />
                ))}
              </ul>
            </div>
          ))}
          {areas.length > AREAS_SHOWN && (
            <button
              type="button"
              onClick={() => setAll((v) => !v)}
              className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
            >
              {all ? "Show fewer rooms" : `Show all ${areas.length} rooms`}
            </button>
          )}
        </div>
      )}
    </motion.section>
  );
}

/** todo_get_items: the list, as Home Assistant has it. */
function TodoList({ props }: { props: Props }) {
  const [open, setOpen] = useState(true);
  const out = resultText(props.result);
  const list = String(props.args?.todo_list ?? "the list");
  if (!out || out.isError) {
    return (
      <div className="my-1">
        <ToolRow icon={<ListTodoIcon />} busy={!out} open={false} onToggle={() => {}} disabled>
          {out ? <span className="text-rose">{out.text}</span> : `Reading ${list}`}
        </ToolRow>
      </div>
    );
  }
  const value = parseToolResult(out.text);
  const items = Array.isArray(value) ? (value as { summary?: string; status?: string }[]) : [];
  return (
    <div className="my-1">
      <ToolRow
        icon={<ListTodoIcon />}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        disabled={!items.length}
        trailing={<span className="tabular-nums">{items.length}</span>}
      >
        {items.length ? list : `${list} is empty`}
      </ToolRow>
      <Reveal open={open && items.length > 0}>
        <ul className="ms-6.5 mt-1 mb-2 space-y-1 text-sm">
          {items.map((item, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: to-do items carry no id, and a list may repeat one.
            <li key={i} className="flex items-center gap-2.5">
              <span
                aria-hidden
                className={cn(
                  "size-3.5 shrink-0 rounded-[4px] border",
                  item.status === "completed"
                    ? "bg-verdigris/60 border-verdigris"
                    : "border-border",
                )}
              />
              <span
                className={cn(item.status === "completed" && "text-muted-foreground line-through")}
              >
                {item.summary}
              </span>
            </li>
          ))}
        </ul>
      </Reveal>
    </div>
  );
}

/** An action Alfred took without asking: one line, and a lit icon when something came on. */
function HomeActionLine({ props, tool }: { props: Props; tool: string }) {
  const args = props.args ?? {};
  const action = describeAction(tool, args);
  const out = resultText(props.result);
  const intent = out && !out.isError ? parseIntentResult(out.text) : null;
  const domain = domainOfCall(
    tool,
    args,
    intent?.success.map((s) => s.id),
  );
  const failedTargets = intent?.failed ?? [];
  const lit =
    !!out &&
    !out.isError &&
    (tool === "HassTurnOn" || tool === "HassMediaUnpause" || tool === "HassLightSet");
  const subject = intent?.success.length
    ? intent.success.map((s) => s.name).join(", ")
    : targetOf(args);
  const running = !out && props.status.type === "running";
  const stopped = !out && props.status.type === "incomplete";

  let text: ReactNode;
  if (running) text = action.sentence.replace(action.verb, action.working);
  else if (stopped) text = `Stopped before it could ${action.sentence.toLowerCase()}`;
  else if (out?.isError) text = <span className="text-rose">Couldn't do that: {out.text}</span>;
  else if (failedTargets.length) {
    text = (
      <span className="text-rose">
        {action.past} {subject || "nothing"}; {failedTargets.map((f) => f.name).join(", ")} didn't
        respond
      </span>
    );
  } else if (tool === "HassTurnOn" || tool === "HassTurnOff") text = `${action.past} ${subject}`;
  else text = action.sentence.replace(action.verb, action.past);

  return (
    <div className="my-1">
      <div className="text-muted-foreground flex min-w-0 items-center gap-2.5 py-1.5 text-sm">
        <motion.span
          aria-hidden
          initial={false}
          animate={
            lit
              ? {
                  color: "var(--brass)",
                  filter: "drop-shadow(0 0 6px var(--brass))",
                  scale: [1, 1.18, 1],
                }
              : {
                  color: "var(--muted-foreground)",
                  filter: "drop-shadow(0 0 0 transparent)",
                  scale: 1,
                }
          }
          transition={{ duration: 0.5, ease: EASE_OUT }}
          className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-4"
        >
          {domainIcon(domain, undefined, subject)}
        </motion.span>
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            running && "shimmer motion-reduce:animate-none",
            out && !out.isError && "text-foreground/90",
          )}
        >
          {text}
        </span>
      </div>
    </div>
  );
}

/** An action that waits for the owner: a lock, a door, the heating, a script. */
function HomeActionCard({
  props,
  tool,
  serverId,
  serverName,
}: {
  props: Props;
  tool: string;
  serverId: string;
  serverName: string;
}) {
  const args = props.args ?? {};
  const action = describeAction(tool, args);
  const out = resultText(props.result);
  const domain = domainOfCall(tool, args);
  const failure = out?.isError ? out.text : undefined;
  const state = stateOf(props, out ? (failure ? { error: failure } : {}) : undefined);
  const description = domain === "script" ? toolDescription(serverId, tool) : undefined;
  const why = whyItAsks(domain);
  return (
    <ActionCard
      label={action.sentence}
      icon={domainIcon(
        domain,
        tool === "HassTurnOff" && domain === "lock" ? "unlocked" : undefined,
        String(args.name ?? ""),
      )}
      state={state}
      heading={
        <>
          {serverName}
          <span className="ms-auto">Home Assistant</span>
        </>
      }
    >
      <p
        className={cn(
          "font-display text-foreground mt-2 text-[1.45rem] leading-snug font-medium",
          state === "done" && "text-foreground/80",
        )}
      >
        {action.sentence}
      </p>
      {description && (
        <p className="text-muted-foreground mt-1 text-sm leading-relaxed">{description}</p>
      )}
      {state === "pending" && why && <p className="text-muted-foreground mt-2 text-xs">{why}</p>}
      {state === "skipped" ? (
        <Skipped />
      ) : state === "failed" ? (
        <Failed>Home Assistant couldn't do it: {failure}</Failed>
      ) : state === "done" ? (
        <Done>{action.sentence.replace(action.verb, action.past)}</Done>
      ) : (
        <ApprovalBar
          props={props}
          approve={action.verb}
          decline="Leave it"
          working={action.working}
          declined="Left as it was"
          danger={action.danger}
        />
      )}
    </ActionCard>
  );
}

/** A tool from any other MCP server: what was asked and what came back. */
function GenericToolCard({
  props,
  tool,
  serverName,
}: {
  props: Props;
  tool: string;
  serverName: string;
}) {
  const [open, setOpen] = useState(false);
  const args = props.args ?? {};
  const out = resultText(props.result);
  const name = humanise(tool);
  const entries = Object.entries(args).filter(([, v]) => v !== undefined && v !== "");
  const details = (
    <div className="mt-2 space-y-2 text-sm">
      {entries.length > 0 && (
        <dl className="grid grid-cols-[minmax(4rem,auto)_1fr] gap-x-3 gap-y-1">
          {entries.map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="text-muted-foreground text-xs leading-5">{humanise(key)}</dt>
              <dd className="min-w-0 [overflow-wrap:anywhere]">
                {typeof value === "string" ? value : JSON.stringify(value)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {out && (
        <pre
          className={cn(
            "scrollbar-thin bg-background/40 max-h-60 overflow-auto rounded-lg p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap",
            out.isError && "text-rose",
          )}
        >
          {out.text}
        </pre>
      )}
    </div>
  );

  if (props.approval) {
    const state = stateOf(props, out ? (out.isError ? { error: out.text } : {}) : undefined);
    return (
      <ActionCard
        label={`Run ${name}`}
        icon={<PlugIcon />}
        state={state}
        heading={
          <>
            {serverName}
            <span className="ms-auto">MCP tool</span>
          </>
        }
      >
        <p className="font-display text-foreground mt-2 text-[1.35rem] leading-snug font-medium">
          {name}
        </p>
        {details}
        {state === "skipped" ? (
          <Skipped />
        ) : state === "failed" ? (
          <Failed>It didn't work.</Failed>
        ) : state === "done" ? (
          <Done>Ran {name}</Done>
        ) : (
          <ApprovalBar
            props={props}
            approve="Run it"
            decline="Don't run"
            working="Running"
            declined="Not run"
          />
        )}
      </ActionCard>
    );
  }

  const running = !out && props.status.type === "running";
  return (
    <div className="my-1">
      <ToolRow
        icon={out?.isError ? <XCircleIcon /> : <PlugIcon />}
        busy={running}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        trailing={<span>{serverName}</span>}
      >
        {running ? `Using ${name}` : out?.isError ? `${name} didn't work` : `Used ${name}`}
      </ToolRow>
      <Reveal open={open}>
        <div className="ms-6.5 mb-2">{details}</div>
      </Reveal>
    </div>
  );
}

/** Any tool from an MCP server, Home Assistant's getting their own cards. */
export const McpToolCard: ToolCallMessagePartComponent<Args, unknown> = (props) => {
  const parsed = parseMcpToolName(props.toolName);
  const server = useMcpServer(parsed?.serverId);
  if (!parsed) return null;
  const { serverId, tool } = parsed;
  const home = server ? server.kind === "home-assistant" : looksLikeHomeAssistant(tool);
  const serverName = server?.name ?? (home ? "Home" : "MCP server");
  if (!home) return <GenericToolCard props={props} tool={tool} serverName={serverName} />;
  if (tool === "GetLiveContext") return <HomeOverview props={props} serverName={serverName} />;
  if (tool === "todo_get_items") return <TodoList props={props} />;
  if (tool === "GetDateTime") {
    return (
      <div className="my-1">
        <ToolRow icon={<ClockIcon />} open={false} onToggle={() => {}} disabled>
          Checked the time with Home Assistant
        </ToolRow>
      </div>
    );
  }
  if (props.approval) {
    return <HomeActionCard props={props} tool={tool} serverId={serverId} serverName={serverName} />;
  }
  if (domainOfCall(tool, props.args ?? {}) === "script" && !tool.startsWith("Hass")) {
    return (
      <div className="my-1">
        <ToolRow icon={<ScrollTextIcon />} open={false} onToggle={() => {}} disabled>
          Ran “{humanise(tool)}”
        </ToolRow>
      </div>
    );
  }
  return <HomeActionLine props={props} tool={tool} />;
};

/** The thread's tool fallback: MCP tools get cards, anything else the stock one. */
export const AlfredToolFallback: ToolCallMessagePartComponent = (props) =>
  isMcpToolName(props.toolName) ? (
    <McpToolCard {...(props as Props)} />
  ) : (
    <ToolFallback {...props} />
  );
