import type {
  ProxmoxAction,
  ProxmoxBackupResult,
  ProxmoxPowerPreview,
  ProxmoxPowerResult,
  ProxmoxStatusResult,
} from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { useQuery } from "@tanstack/react-query";
import { ArchiveIcon, PowerIcon, ServerIcon } from "lucide-react";
import { Meter } from "@/features/settings/InfrastructureSettings";
import { shortDate } from "@/features/settings/parts";
import {
  ActionCard,
  ApprovalBar,
  Done,
  Failed,
  Skipped,
  stateOf,
} from "@/features/tools/google/parts";
import { Line, Problem, Waiting } from "@/features/tools/home/HomeCards";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";

/** proxmox_status: the server at a glance. What's wrong comes first. */
export const ProxmoxStatusCard: ToolCallMessagePartComponent<
  Record<string, never>,
  ProxmoxStatusResult
> = ({ result, status }) => {
  if (!result) {
    return (
      <Waiting icon={<ServerIcon />} status={status}>
        Looking at the server
      </Waiting>
    );
  }
  if (result.error) {
    return <Problem icon={<ServerIcon />}>Couldn't see the server: {result.error}</Problem>;
  }
  const lastRun = result.backupRuns[0];
  const warnings = [
    ...result.nodes.filter((n) => n.status !== "online").map((n) => `${n.name} is ${n.status}.`),
    ...(lastRun && !/^(OK|running|WARNINGS)/.test(lastRun.result)
      ? [`The last backup run, on ${shortDate(lastRun.at)}, failed: ${lastRun.result}.`]
      : []),
    ...(result.problems ?? []),
  ];
  return (
    <section
      aria-label="Your server right now"
      className="glass-strong border-glass-border my-2 rounded-2xl border px-4 pt-3.5 pb-4 sm:px-5"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <ServerIcon className="text-brass size-3.5" />
        Your server right now
      </p>
      {warnings.map((warning) => (
        <p key={warning} className="text-rose mt-2 text-sm">
          {warning}
        </p>
      ))}
      <ul className="mt-3 space-y-1.5 text-sm">
        {result.guests.map((guest) => (
          <li key={guest.id} className="flex flex-wrap items-baseline gap-x-3">
            <span
              aria-hidden
              className={cn(
                "size-1.5 shrink-0 self-center rounded-full",
                guest.status === "running" ? "bg-verdigris" : "bg-muted-foreground/40",
              )}
            />
            <span className="text-foreground min-w-0 truncate">{guest.name}</span>
            <span className="text-muted-foreground ms-auto text-xs tabular-nums">
              {guest.uptime
                ? `Up ${guest.uptime}, CPU ${guest.cpuPercent}%, memory ${guest.memoryPercent}%`
                : guest.status}
              {guest.lastBackup
                ? `, backed up ${shortDate(guest.lastBackup.at)}`
                : ", no backup found"}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-4 space-y-3">
        {result.storage.map((item) => (
          <Meter
            key={`${item.node}/${item.name}`}
            label={item.name}
            percent={item.usedPercent}
            detail={`${item.usedGB} of ${item.totalGB} GB, ${item.usedPercent}% full`}
          />
        ))}
      </div>
    </section>
  );
};

const ACTIONS: Record<ProxmoxAction, { verb: string; doing: string; done: string }> = {
  start: { verb: "Start", doing: "Starting", done: "Started" },
  shutdown: { verb: "Shut down", doing: "Shutting down", done: "Shut down" },
  stop: { verb: "Stop", doing: "Stopping", done: "Stopped" },
  reboot: { verb: "Reboot", doing: "Rebooting", done: "Rebooted" },
};

type PowerArgs = { guest?: string | number; action?: ProxmoxAction };

/** proxmox_power: a line for a start, and a card that asks before anything that turns one off. */
export const ProxmoxPowerCard: ToolCallMessagePartComponent<PowerArgs, ProxmoxPowerResult> = (
  props,
) => {
  const { guest = "a machine", action = "start" } = props.args ?? {};
  const { result } = props;
  const words = ACTIONS[action] ?? ACTIONS.start;
  const state = stateOf(props, result);
  const asking = Boolean(props.approval) && state === "pending";
  // Looked up by the server, so the card names the real machine and not only what Alfred typed.
  const preview = useQuery({
    queryKey: [...queryKeys.proxmox, "preview", String(guest), action],
    queryFn: () =>
      api<ProxmoxPowerPreview>(
        `/api/proxmox/power-preview?${new URLSearchParams({ guest: String(guest), action })}`,
      ),
    enabled: asking,
    retry: false,
  });
  const name = result?.guest ?? preview.data?.name ?? guest;
  const finished =
    result?.finished === false
      ? `${words.doing} ${name}. Proxmox was still at it after a minute`
      : `${words.done} ${name}`;

  if (!props.approval) {
    if (!result) {
      return (
        <Waiting icon={<PowerIcon />} status={props.status}>{`${words.doing} ${name}`}</Waiting>
      );
    }
    return result.error ? (
      <Problem icon={<PowerIcon />}>
        Couldn't {words.verb.toLowerCase()} {name}: {result.error}
      </Problem>
    ) : (
      <Line icon={<PowerIcon />}>{finished}</Line>
    );
  }
  return (
    <ActionCard
      label={`${words.verb} ${name}`}
      icon={<PowerIcon />}
      state={state}
      heading={preview.data ? `Proxmox, machine ${preview.data.id}` : "Proxmox"}
    >
      <p className="font-display text-foreground mt-2 text-[1.45rem] leading-snug font-medium">
        {words.verb} {name}
      </p>
      {asking && action === "stop" && (
        <p className="text-muted-foreground mt-1 text-sm">
          This pulls the plug. Anything it hasn't saved is lost.
        </p>
      )}
      {asking && (preview.data?.warning || preview.isError) && (
        <p className="text-rose mt-1 text-sm">{preview.data?.warning ?? preview.error?.message}</p>
      )}
      {state === "skipped" ? (
        <Skipped />
      ) : state === "failed" ? (
        <Failed>{result?.error}</Failed>
      ) : state === "done" ? (
        <Done>{finished}</Done>
      ) : (
        <ApprovalBar
          props={props}
          approve={words.verb}
          decline="Leave it"
          working={`${words.doing} ${name}`}
          declined="Left as it was"
          danger
        />
      )}
    </ActionCard>
  );
};

/** proxmox_backup: one line, as it just runs. */
export const ProxmoxBackupCard: ToolCallMessagePartComponent<
  { guest?: string | number },
  ProxmoxBackupResult
> = ({ args, result, status }) => {
  const name = result?.guest ?? args?.guest ?? "a machine";
  if (!result) {
    return <Waiting icon={<ArchiveIcon />} status={status}>{`Backing up ${name}`}</Waiting>;
  }
  if (result.error) {
    return (
      <Problem icon={<ArchiveIcon />}>
        Couldn't back up {name}: {result.error}
      </Problem>
    );
  }
  return (
    <Line icon={<ArchiveIcon />}>
      {result.finished
        ? `Backed up ${name} to ${result.storage}`
        : `Started backing up ${name} to ${result.storage}. It carries on in Proxmox`}
    </Line>
  );
};
