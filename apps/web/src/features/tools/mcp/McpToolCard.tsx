import type { ToolCallMessagePartComponent, ToolCallMessagePartProps } from "@assistant-ui/react";
import { PlugIcon, XCircleIcon } from "lucide-react";
import { useState } from "react";
import { ToolFallback } from "@/components/assistant-ui/elements/tool-fallback.aui";
import { useMcpServer } from "@/features/connections/queries";
import {
  ActionCard,
  ApprovalBar,
  Done,
  Failed,
  MOVED_ON,
  Skipped,
  stateOf,
} from "@/features/tools/google/parts";
import { Reveal, ToolRow } from "@/features/tools/web/parts";
import { cn } from "@/lib/utils";
import { humanise, isMcpToolName, parseMcpToolName, resultText } from "./format";

type Args = Record<string, unknown>;
type Props = ToolCallMessagePartProps<Args, unknown>;

/** A tool from an MCP server: what was asked and what came back. */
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
  // Of several actions, the ones after the first wait for its answer.
  const title = running
    ? `Using ${name}`
    : !out
      ? `${name} is next`
      : out.text === MOVED_ON
        ? `${name} wasn't run`
        : out.isError
          ? `${name} didn't work`
          : `Used ${name}`;
  return (
    <div className="my-1">
      <ToolRow
        icon={out?.isError ? <XCircleIcon /> : <PlugIcon />}
        busy={running}
        open={open}
        onToggle={() => setOpen((o) => !o)}
        trailing={<span>{serverName}</span>}
      >
        {title}
      </ToolRow>
      <Reveal open={open}>
        <div className="ms-6.5 mb-2">{details}</div>
      </Reveal>
    </div>
  );
}

/** Any tool from an MCP server. */
const McpToolCard: ToolCallMessagePartComponent<Args, unknown> = (props) => {
  const parsed = parseMcpToolName(props.toolName);
  const server = useMcpServer(parsed?.serverId);
  if (!parsed) return null;
  return (
    <GenericToolCard props={props} tool={parsed.tool} serverName={server?.name ?? "MCP server"} />
  );
};

/** The thread's tool fallback: MCP tools get cards, anything else the stock one. */
export const AlfredToolFallback: ToolCallMessagePartComponent = (props) =>
  isMcpToolName(props.toolName) ? (
    <McpToolCard {...(props as Props)} />
  ) : (
    <ToolFallback {...props} />
  );
