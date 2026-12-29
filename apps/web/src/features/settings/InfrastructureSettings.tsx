import type { SystemStatus } from "@alfred/shared";
import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { Switch } from "@/components/ui/switch";
import { fileSize } from "@/features/tools/google/format";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { useDebug } from "@/stores/debug";
import { PageHeading, Section } from "./parts";

/** "3 days, 4 hours", "5 hours, 2 minutes", "12 minutes". */
export function duration(seconds: number): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days) return hours ? `${plural(days, "day")}, ${plural(hours, "hour")}` : plural(days, "day");
  if (hours) return `${plural(hours, "hour")}, ${plural(minutes, "minute")}`;
  return seconds < 60 ? "less than a minute" : plural(minutes, "minute");
}

/** A labelled bar: brass while there's room, rose once it's nearly full. */
export function Meter({
  label,
  percent,
  detail,
}: {
  label: string;
  percent: number;
  detail: string;
}) {
  const full = Math.min(100, Math.max(0, percent));
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-foreground">{label}</span>
        <span className="text-muted-foreground text-xs tabular-nums">{detail}</span>
      </div>
      <meter className="sr-only" aria-label={label} value={full} min={0} max={100}>
        {detail}
      </meter>
      <div aria-hidden className="bg-muted/60 mt-1.5 h-1.5 overflow-hidden rounded-full">
        <div
          className={cn(
            "bar-fill h-full rounded-full transition-[width] duration-500",
            full > 85 ? "bg-rose" : "bg-brass",
          )}
          style={{ width: `${full}%` }}
        />
      </div>
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <>
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="text-foreground [overflow-wrap:anywhere]">{children}</dd>
  </>
);

const List = ({ children }: { children: React.ReactNode }) => (
  <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">{children}</dl>
);

export function InfrastructureSettings() {
  const status = useQuery({
    queryKey: queryKeys.system,
    queryFn: () => api<SystemStatus>("/api/system"),
    refetchInterval: 5000,
  });
  const debug = useDebug();
  const switchId = useId();
  const info = status.data;

  return (
    <div>
      <PageHeading title="Infrastructure">
        How busy Alfred's server is, and its storage. It updates every few seconds.
      </PageHeading>

      <label htmlFor={switchId} className="mt-5 flex items-center gap-2.5 text-sm">
        <Switch id={switchId} checked={debug.on} onCheckedChange={debug.setOn} />
        Debug mode: show live use in a small panel on every page
      </label>

      {status.isError && (
        <p className="text-rose mt-4 text-sm">
          Couldn't load these details: {status.error.message}
        </p>
      )}
      {status.isPending && <p className="text-muted-foreground mt-4 text-sm">Measuring</p>}

      {info && (
        <>
          <Section title="Use right now">
            <div className="mt-3 space-y-4">
              <Meter
                label="Processor"
                percent={info.cpu.percent}
                detail={`${info.cpu.percent}% of ${info.cpu.cores} cores. Average load over the last 1, 5 and 15 minutes: ${info.cpu.load.join(", ")}`}
              />
              <Meter
                label="Memory"
                percent={(info.memory.used / info.memory.total) * 100}
                detail={`${fileSize(info.memory.used)} of ${fileSize(info.memory.total)}`}
              />
              <p className="text-muted-foreground text-xs">
                Alfred itself uses {fileSize(info.alfred.memory)} of memory and{" "}
                {info.alfred.cpuPercent}% of the processor.
              </p>
            </div>
          </Section>

          <Section title="Storage">
            {info.disk ? (
              <div className="mt-3">
                <Meter
                  label="Disk"
                  percent={((info.disk.total - info.disk.free) / info.disk.total) * 100}
                  detail={`${fileSize(info.disk.free)} free of ${fileSize(info.disk.total)}`}
                />
              </div>
            ) : (
              <p className="text-muted-foreground mt-1 text-sm">Couldn't measure the disk.</p>
            )}
            <List>
              <Row label="Data folder">{info.disk?.path ?? ""}</Row>
              <Row label="Database">{fileSize(info.data.database)}</Row>
              <Row label="Uploads">
                {fileSize(info.data.uploads)} in {info.data.uploadCount}{" "}
                {info.data.uploadCount === 1 ? "file" : "files"}
              </Row>
              <Row label="Chats">
                {info.data.chats} {info.data.chats === 1 ? "chat" : "chats"}, {info.data.messages}{" "}
                {info.data.messages === 1 ? "message" : "messages"}
              </Row>
              <Row label="Memories">{info.data.memories}</Row>
            </List>
          </Section>

          <Section title="Ollama">
            <List>
              <Row label="Address">{info.ollamaInfo.url}</Row>
              <Row label="State">
                {info.ollama.reachable
                  ? `Running${info.ollamaInfo.version ? `, version ${info.ollamaInfo.version}` : ""}`
                  : "Not reachable"}
              </Row>
              {info.ollama.reachable && (
                <Row label="In memory">
                  {info.ollama.loaded.length === 0
                    ? "No model right now"
                    : info.ollama.loaded.map((model) => (
                        <span key={model.name} className="block">
                          {model.name}, {fileSize(model.size)}
                          {model.size > 0 &&
                            `, ${Math.round((model.vram / model.size) * 100)}% on the graphics card`}
                        </span>
                      ))}
                </Row>
              )}
            </List>
          </Section>

          <Section title="Connections">
            <List>
              <Row label="Google accounts">{info.connections.googleAccounts}</Row>
              <Row label="MCP servers on">{info.connections.mcpServers}</Row>
              <Row label="Home Assistant">
                {info.connections.homeAssistant ? "Set up" : "Not set up"}
              </Row>
              <Row label="Proxmox">{info.connections.proxmox ? "Set up" : "Not set up"}</Row>
              <Row label="MQTT broker">
                {!info.connections.broker
                  ? "Not set up"
                  : info.connections.broker.connected
                    ? "Connected"
                    : (info.connections.broker.error ?? "Connecting")}
              </Row>
              <Row label="Devices for notifications">{info.connections.pushDevices}</Row>
              <Row label="Scheduled prompts on">{info.connections.schedules}</Row>
            </List>
          </Section>

          <Section title="Container">
            <List>
              <Row label="Host name">{info.host.hostname}</Row>
              <Row label="System">{info.host.os}</Row>
              <Row label="Up for">{duration(info.host.uptime)}</Row>
              <Row label="Alfred up for">{duration(info.host.alfredUptime)}</Row>
              <Row label="Alfred">{info.host.version}</Row>
              <Row label="Node.js">{info.host.node}</Row>
            </List>
          </Section>
        </>
      )}
    </div>
  );
}
