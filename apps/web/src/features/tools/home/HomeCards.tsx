import type {
  HomeAutomationResult,
  HomeEntityView,
  HomeHistoryResult,
  HomeLogbookResult,
  HomeNotifyResult,
  HomeServiceResult,
  HomeServicesResult,
  HomeSnapshotResult,
  HomeStatesResult,
} from "@alfred/shared";
import type { ToolCallMessagePartComponent, ToolCallMessagePartProps } from "@assistant-ui/react";
import {
  BellIcon,
  BlindsIcon,
  BotIcon,
  CctvIcon,
  CircleDotIcon,
  DoorClosedIcon,
  DoorOpenIcon,
  FanIcon,
  GaugeIcon,
  HistoryIcon,
  HouseIcon,
  LightbulbIcon,
  ListIcon,
  LockIcon,
  LockOpenIcon,
  PowerIcon,
  ScrollTextIcon,
  ShieldIcon,
  ShieldOffIcon,
  SparklesIcon,
  SpeakerIcon,
  ThermometerIcon,
  Trash2Icon,
  UserIcon,
  WarehouseIcon,
  WorkflowIcon,
} from "lucide-react";
import { motion } from "motion/react";
import { type ReactNode, useState } from "react";
import {
  ActionCard,
  ApprovalBar,
  Done,
  Failed,
  Skipped,
  stateOf,
} from "@/features/tools/google/parts";
import { Reveal, staggerItem, ToolRow } from "@/features/tools/web/parts";
import { cn } from "@/lib/utils";
import {
  byArea,
  describeCall,
  domainOf,
  humanise,
  idsOf,
  isActive,
  isGarage,
  isWarning,
  nameFromId,
  type ServiceCall,
  stateLabel,
  stepText,
  summarise,
  whyItAsks,
} from "./format";

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

type Status = ToolCallMessagePartProps["status"];

/** The icon for an entity, matched to its state where that changes the picture. */
function entityIcon(id: string, state?: string, garage = /garage/i.test(id)): ReactNode {
  switch (domainOf(id)) {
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
      return garage ? <WarehouseIcon /> : <BlindsIcon />;
    case "alarm_control_panel":
      return state === "disarmed" ? <ShieldOffIcon /> : <ShieldIcon />;
    case "binary_sensor":
      return state === "on" ? <DoorOpenIcon /> : <DoorClosedIcon />;
    case "sensor":
      return /temp/i.test(id) ? <ThermometerIcon /> : <GaugeIcon />;
    case "camera":
      return <CctvIcon />;
    case "person":
      return <UserIcon />;
    case "automation":
      return <WorkflowIcon />;
    case "scene":
    case "script":
      return <SparklesIcon />;
    case "vacuum":
      return <BotIcon />;
    default:
      return <CircleDotIcon />;
  }
}

/** A one-line card with nothing to open. */
export function Line({
  icon,
  busy,
  children,
}: {
  icon: ReactNode;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="my-1">
      <ToolRow icon={icon} busy={busy} open={false} onToggle={() => {}} disabled>
        {children}
      </ToolRow>
    </div>
  );
}

/** While a tool runs, or once it was stopped before it answered. */
export function Waiting({
  icon,
  status,
  children,
}: {
  icon: ReactNode;
  status: Status;
  children: string;
}) {
  const stopped = status.type === "incomplete";
  return (
    <Line icon={icon} busy={!stopped}>
      {stopped ? `Stopped: ${children.toLowerCase()}` : children}
    </Line>
  );
}

export function Problem({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <Line icon={icon}>
      <span className="text-rose">{children}</span>
    </Line>
  );
}

/** A device as a chip: lit when it's on, rose when it needs a look. */
function EntityChip({ entity, index }: { entity: HomeEntityView; index: number }) {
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
        {entityIcon(entity.id, entity.state, isGarage(entity))}
      </span>
      <span className="text-foreground min-w-0 flex-1 truncate" title={entity.id}>
        {entity.name}
      </span>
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

type StatesArgs = {
  domain?: string;
  area?: string;
  search?: string;
  entity_id?: string | string[];
};

/** What a look at the house was about: "The house right now", "Kitchen", "Automations". */
function statesTitle(args: StatesArgs): string {
  if (args.area) return humanise(args.area);
  if (args.domain) return `${humanise(args.domain)}s`;
  if (args.search) return `Matching “${args.search}”`;
  if (args.entity_id) return "Those devices";
  return "The house right now";
}

/** home_states: the house at a glance, room by room, with anything that needs a look on top. */
export const HomeStatesCard: ToolCallMessagePartComponent<StatesArgs, HomeStatesResult> = ({
  args,
  result,
  status,
}) => {
  const [all, setAll] = useState(false);
  if (!result)
    return (
      <Waiting icon={<HouseIcon />} status={status}>
        Looking around the house
      </Waiting>
    );
  if (result.error) {
    return <Problem icon={<HouseIcon />}>Couldn't see the house: {result.error}</Problem>;
  }
  const { entities } = result;
  const one =
    entities.length === 1 && typeof args?.entity_id === "string" ? entities[0] : undefined;
  if (one) {
    return (
      <Line icon={entityIcon(one.id, one.state, isGarage(one))}>
        {one.name}: <span className="text-foreground">{stateLabel(one)}</span>
      </Line>
    );
  }
  const title = statesTitle(args ?? {});
  const areas = byArea(entities);
  const grouped = areas.length > 1;
  const shown = all ? areas : areas.slice(0, AREAS_SHOWN);
  const warnings = entities.filter(isWarning);
  return (
    <motion.section
      aria-label={title}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.32, ease: EASE_OUT }}
      className="glass-strong border-glass-border my-2 rounded-2xl border px-4 pt-3.5 pb-4 sm:px-5"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <HouseIcon className="text-brass size-3.5" />
        {title}
        <span className="ms-auto tabular-nums">
          {result.total > entities.length
            ? `${entities.length} of ${result.total}`
            : result.total === 1
              ? "1 entity"
              : `${result.total} entities`}
        </span>
      </p>
      {warnings.length > 0 && (
        <p className="text-rose mt-2 text-sm">
          {warnings.map((e) => `${e.name} is ${stateLabel(e).toLowerCase()}`).join(", ")}.
        </p>
      )}
      {entities.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-sm">Nothing in Home Assistant matched.</p>
      ) : (
        <div className="mt-3 space-y-3.5">
          {shown.map((group) => (
            <div key={group.area}>
              {grouped && <h4 className="text-muted-foreground mb-1.5 text-xs">{group.area}</h4>}
              <ul className="grid gap-1.5 sm:grid-cols-2">
                {group.entities.map((entity, i) => (
                  <EntityChip key={entity.id} entity={entity} index={i} />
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
};

type ServiceArgs = ServiceCall & { return_response?: boolean };

/** What came back from a call, for the small print. */
function Response({ value }: { value: unknown }) {
  return (
    <pre className="scrollbar-thin bg-background/40 ms-6.5 mb-2 max-h-60 overflow-auto rounded-lg p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

/** A call Alfred made without asking: one line, with the icon lighting up when something came on. */
function ServiceLine({
  call,
  result,
  status,
}: {
  call: ServiceArgs;
  result?: HomeServiceResult;
  status: Status;
}) {
  const [open, setOpen] = useState(false);
  const names = Object.fromEntries((result?.states ?? []).map((s) => [s.id, s.name]));
  const words = describeCall(call, names);
  const first = result?.states?.[0];
  const id = first?.id ?? idsOf(call)[0] ?? `${call.domain}.`;
  const lit =
    !!result && !result.error && (call.service === "turn_on" || call.service === "media_play");
  if (!result) {
    return (
      <Waiting icon={entityIcon(id)} status={status}>
        {words.working}
      </Waiting>
    );
  }
  if (result.error) {
    return <Problem icon={entityIcon(id)}>Couldn't do that: {result.error}</Problem>;
  }
  const single = result.states.length === 1 ? first : undefined;
  const hasResponse = result.response !== undefined && result.response !== null;
  return (
    <div className="my-1">
      <ToolRow
        icon={
          <motion.span
            aria-hidden
            initial={false}
            animate={
              lit ? { scale: [1, 1.18, 1], filter: "drop-shadow(0 0 6px var(--brass))" } : {}
            }
            transition={{ duration: 0.5, ease: EASE_OUT }}
            className="flex items-center justify-center [&_svg]:size-4"
          >
            {entityIcon(id, first?.state)}
          </motion.span>
        }
        open={open}
        onToggle={() => setOpen((o) => !o)}
        disabled={!hasResponse}
        trailing={single ? <span>{stateLabel(single)}</span> : undefined}
      >
        <span className="text-foreground/90">{words.done}</span>
      </ToolRow>
      {hasResponse && (
        <Reveal open={open}>
          <Response value={result.response} />
        </Reveal>
      )}
    </div>
  );
}

/** home_call_service: a line when it just happened, a card when it waits for the owner. */
export const HomeServiceCard: ToolCallMessagePartComponent<ServiceArgs, HomeServiceResult> = (
  props,
) => {
  const call = props.args ?? { domain: "", service: "" };
  if (!props.approval)
    return <ServiceLine call={call} result={props.result} status={props.status} />;
  const names = Object.fromEntries((props.result?.states ?? []).map((s) => [s.id, s.name]));
  const words = describeCall(call, names);
  const state = stateOf(props, props.result);
  const id = idsOf(call)[0] ?? `${call.domain}.`;
  return (
    <ActionCard
      label={words.sentence}
      icon={entityIcon(id, call.service === "unlock" ? "unlocked" : undefined)}
      state={state}
      heading={
        <>
          Home Assistant
          <span className="ms-auto font-mono">
            {call.domain}.{call.service}
          </span>
        </>
      }
    >
      <p
        className={cn(
          "font-display text-foreground mt-2 text-[1.45rem] leading-snug font-medium",
          state === "done" && "text-foreground/80",
        )}
      >
        {words.sentence}
      </p>
      {state === "pending" && (
        <p className="text-muted-foreground mt-1 text-xs">{whyItAsks(call)}</p>
      )}
      {state === "skipped" ? (
        <Skipped />
      ) : state === "failed" ? (
        <Failed>Home Assistant couldn't do it: {props.result?.error}</Failed>
      ) : state === "done" ? (
        <Done>{words.done}</Done>
      ) : (
        <ApprovalBar
          props={props}
          approve={words.verb}
          decline="Leave it"
          working={words.working}
          declined="Left as it was"
          danger={words.danger}
        />
      )}
    </ActionCard>
  );
};

/** home_list_services: what Home Assistant can do, for Alfred's own reference. */
export const HomeServicesCard: ToolCallMessagePartComponent<
  { domain?: string },
  HomeServicesResult
> = ({ args, result, status }) => {
  const what = args?.domain
    ? `the ${humanise(args.domain).toLowerCase()} services`
    : "every service";
  if (!result) return <Waiting icon={<ListIcon />} status={status}>{`Looking up ${what}`}</Waiting>;
  if (result.error) return <Problem icon={<ListIcon />}>{result.error}</Problem>;
  const count = result.domains.reduce((sum, d) => sum + d.services.length, 0);
  return (
    <Line icon={<ListIcon />}>
      Looked up {what}, <span className="tabular-nums">{count}</span> in all
    </Line>
  );
};

type HistoryArgs = { entity_id?: string | string[]; hours?: number };

/** home_history: where something has been, as now, low and high. */
export const HomeHistoryCard: ToolCallMessagePartComponent<HistoryArgs, HomeHistoryResult> = ({
  args,
  result,
  status,
}) => {
  const [open, setOpen] = useState(false);
  const hours = args?.hours ?? 24;
  const span = hours === 24 ? "the last day" : `the last ${hours} hours`;
  if (!result)
    return <Waiting icon={<HistoryIcon />} status={status}>{`Looking back over ${span}`}</Waiting>;
  if (result.error)
    return <Problem icon={<HistoryIcon />}>Couldn't read the history: {result.error}</Problem>;
  const rows = result.series.map((series) => ({ series, summary: summarise(series.points) }));
  const first = rows[0];
  const unit = first?.series.unit ? ` ${first.series.unit}` : "";
  const range =
    rows.length === 1 && first?.summary.low !== undefined
      ? `${first.summary.low} to ${first.summary.high}${unit}`
      : undefined;
  return (
    <div className="my-1">
      <ToolRow
        icon={<HistoryIcon />}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        disabled={!rows.length}
        trailing={range ? <span className="tabular-nums">{range}</span> : undefined}
      >
        {rows.length === 1 && first
          ? `${first.series.name} over ${span}`
          : rows.length
            ? `${rows.length} histories over ${span}`
            : `No history for ${span}`}
      </ToolRow>
      <Reveal open={open}>
        <dl className="ms-6.5 mt-1 mb-2 space-y-1.5 text-sm">
          {rows.map(({ series, summary }) => (
            <div key={series.id} className="flex flex-wrap items-baseline gap-x-3">
              <dt className="text-foreground">{series.name}</dt>
              <dd className="text-muted-foreground tabular-nums">
                {summary.low !== undefined
                  ? `now ${summary.now}${series.unit ? ` ${series.unit}` : ""}, low ${summary.low}, high ${summary.high}`
                  : `now ${stateLabel({ id: series.id, name: series.name, state: summary.now }).toLowerCase()}, changed ${summary.changes === 1 ? "once" : `${summary.changes} times`}`}
              </dd>
            </div>
          ))}
        </dl>
      </Reveal>
    </div>
  );
};

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

/** home_logbook: what happened, newest first. */
export const HomeLogbookCard: ToolCallMessagePartComponent<
  { hours?: number },
  HomeLogbookResult
> = ({ result, status }) => {
  const [open, setOpen] = useState(true);
  if (!result)
    return (
      <Waiting icon={<ScrollTextIcon />} status={status}>
        Reading the logbook
      </Waiting>
    );
  if (result.error)
    return <Problem icon={<ScrollTextIcon />}>Couldn't read the logbook: {result.error}</Problem>;
  const { entries } = result;
  return (
    <div className="my-1">
      <ToolRow
        icon={<ScrollTextIcon />}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        disabled={!entries.length}
        trailing={<span className="tabular-nums">{entries.length}</span>}
      >
        {entries.length ? "The logbook" : "Nothing in the logbook"}
      </ToolRow>
      <Reveal open={open && entries.length > 0}>
        <ol className="ms-6.5 mt-1 mb-2 space-y-1 text-sm">
          {entries.map((entry, i) => (
            <motion.li
              // biome-ignore lint/suspicious/noArrayIndexKey: entries carry no id, and two can match.
              key={i}
              {...staggerItem(i)}
              className="flex min-w-0 items-baseline gap-3"
            >
              <time
                dateTime={entry.at}
                className="text-muted-foreground shrink-0 text-xs tabular-nums"
              >
                {clock(entry.at)}
              </time>
              <span className="min-w-0 truncate">
                <span className="text-foreground">{entry.name}</span>{" "}
                <span className="text-muted-foreground">{entry.message}</span>
              </span>
            </motion.li>
          ))}
        </ol>
      </Reveal>
    </div>
  );
};

type Step = Record<string, unknown>;

/** An automation's triggers, conditions and actions, a line each. */
function Steps({ config }: { config: Record<string, unknown> }) {
  const parts: [string, unknown][] = [
    ["When", config.triggers ?? config.trigger],
    ["If", config.conditions ?? config.condition],
    ["Then", config.actions ?? config.action],
  ];
  return (
    <dl className="mt-2 space-y-1.5 text-sm">
      {parts.map(([label, value]) => {
        const steps = (Array.isArray(value) ? value : value ? [value] : []) as Step[];
        if (!steps.length) return null;
        return (
          <div key={label} className="grid grid-cols-[3rem_1fr] items-baseline gap-2">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="min-w-0 space-y-0.5 [overflow-wrap:anywhere]">
              {steps.map((step, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: steps carry no id.
                <p key={i}>{stepText(step)}</p>
              ))}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** home_get_automation: an automation, opened to read. */
export const AutomationReadCard: ToolCallMessagePartComponent<
  { entity_id?: string },
  HomeAutomationResult
> = ({ args, result, status }) => {
  const [open, setOpen] = useState(false);
  const name = nameFromId(args?.entity_id ?? "automation");
  if (!result)
    return <Waiting icon={<WorkflowIcon />} status={status}>{`Reading “${name}”`}</Waiting>;
  if (result.error) return <Problem icon={<WorkflowIcon />}>{result.error}</Problem>;
  return (
    <div className="my-1">
      <ToolRow icon={<WorkflowIcon />} open={open} onToggle={() => setOpen((o) => !o)}>
        Read the automation “{result.alias ?? name}”
      </ToolRow>
      <Reveal open={open}>
        <div className="ms-6.5 mb-2">
          <Steps config={result.config ?? {}} />
        </div>
      </Reveal>
    </div>
  );
};

type SaveArgs = {
  entity_id?: string;
  alias?: string;
  description?: string;
  triggers?: Step[];
  conditions?: Step[];
  actions?: Step[];
};

/** home_save_automation: saved straight away, unless it works a lock, the alarm or a garage door. */
export const AutomationSaveCard: ToolCallMessagePartComponent<SaveArgs, HomeAutomationResult> = (
  props,
) => {
  const [open, setOpen] = useState(false);
  const args = props.args ?? {};
  const alias = args.alias ?? "the automation";
  const verb = args.entity_id ? "Change" : "Save";
  const steps = <Steps config={args as Record<string, unknown>} />;
  if (props.approval) {
    const state = stateOf(props, props.result);
    return (
      <ActionCard
        label={`${verb} the automation “${alias}”`}
        icon={<WorkflowIcon />}
        state={state}
        heading={
          <>
            Home Assistant
            <span className="ms-auto">
              {args.entity_id ? "Changed automation" : "New automation"}
            </span>
          </>
        }
      >
        <p className="font-display text-foreground mt-2 text-[1.45rem] leading-snug font-medium">
          {alias}
        </p>
        {args.description && (
          <p className="text-muted-foreground mt-1 text-sm">{args.description}</p>
        )}
        {steps}
        {state === "pending" && (
          <p className="text-muted-foreground mt-2 text-xs">
            It works a lock, the alarm or a garage door, so it waits for your OK.
          </p>
        )}
        {state === "skipped" ? (
          <Skipped />
        ) : state === "failed" ? (
          <Failed>Home Assistant didn't save it: {props.result?.error}</Failed>
        ) : state === "done" ? (
          <Done>Saved “{alias}”</Done>
        ) : (
          <ApprovalBar
            props={props}
            approve={verb}
            decline="Don't save"
            working="Saving"
            declined="Not saved"
          />
        )}
      </ActionCard>
    );
  }
  if (!props.result) {
    return <Waiting icon={<WorkflowIcon />} status={props.status}>{`Saving “${alias}”`}</Waiting>;
  }
  if (props.result.error) {
    return (
      <Problem icon={<WorkflowIcon />}>
        Couldn't save “{alias}”: {props.result.error}
      </Problem>
    );
  }
  return (
    <div className="my-1">
      <ToolRow icon={<WorkflowIcon />} open={open} onToggle={() => setOpen((o) => !o)}>
        <span className="text-foreground/90">
          {args.entity_id ? "Changed" : "Saved"} the automation “{alias}”
        </span>
      </ToolRow>
      <Reveal open={open}>
        <div className="ms-6.5 mb-2">{steps}</div>
      </Reveal>
    </div>
  );
};

/** home_delete_automation */
export const AutomationDeleteCard: ToolCallMessagePartComponent<
  { entity_id?: string },
  HomeAutomationResult
> = ({ args, result, status }) => {
  const name = nameFromId(args?.entity_id ?? "automation");
  if (!result)
    return <Waiting icon={<Trash2Icon />} status={status}>{`Deleting “${name}”`}</Waiting>;
  if (result.error) return <Problem icon={<Trash2Icon />}>{result.error}</Problem>;
  return <Line icon={<Trash2Icon />}>Deleted the automation “{name}”</Line>;
};

/** home_camera_snapshot: the picture, and what Alfred saw in it. */
export const CameraSnapshotCard: ToolCallMessagePartComponent<
  { entity_id?: string },
  HomeSnapshotResult
> = ({ args, result, status }) => {
  const name = nameFromId(args?.entity_id ?? "camera");
  if (!result)
    return <Waiting icon={<CctvIcon />} status={status}>{`Looking through ${name}`}</Waiting>;
  if (result.error || !result.uploadId) {
    return (
      <Problem icon={<CctvIcon />}>
        Couldn't see through {result.name}: {result.error}
      </Problem>
    );
  }
  return (
    <motion.figure
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.32, ease: EASE_OUT }}
      className="glass-strong border-glass-border my-2 max-w-md overflow-hidden rounded-2xl border"
    >
      <a href={`/api/uploads/${result.uploadId}/content`} target="_blank" rel="noopener noreferrer">
        <img
          src={`/api/uploads/${result.uploadId}/content`}
          alt={`Snapshot from ${result.name}`}
          className="aspect-video w-full object-cover"
        />
      </a>
      <figcaption className="px-4 py-3 text-sm">
        <span className="text-muted-foreground flex items-center gap-2 text-xs">
          <CctvIcon className="text-brass size-3.5" />
          {result.name}, just now
        </span>
        {result.seen && <p className="text-foreground/90 mt-1.5 leading-relaxed">{result.seen}</p>}
      </figcaption>
    </motion.figure>
  );
};

/** Where a notification went, in words. */
function notifyTarget(target: string | undefined): string {
  if (!target || target === "notify") return "with Home Assistant";
  if (target === "home_assistant") return "to Home Assistant's notifications";
  return `to ${humanise(target.replace(/^mobile_app_/, ""))}`;
}

/** home_notify */
export const HomeNotifyCard: ToolCallMessagePartComponent<
  { message?: string; title?: string },
  HomeNotifyResult
> = ({ args, result, status }) => {
  const what = args?.title || args?.message || "a notification";
  if (!result) return <Waiting icon={<BellIcon />} status={status}>{`Sending “${what}”`}</Waiting>;
  if (result.error) return <Problem icon={<BellIcon />}>Couldn't send it: {result.error}</Problem>;
  return (
    <Line icon={<BellIcon />}>
      Sent “{what}” {notifyTarget(result.target)}
    </Line>
  );
};
