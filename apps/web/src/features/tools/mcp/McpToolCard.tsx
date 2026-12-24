import type { McpRunManyResult } from "@alfred/shared";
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
import { Line, Reveal, ToolRow } from "@/features/tools/web/parts";
import { cn } from "@/lib/utils";
import { humanise, isMcpToolName, parseMcpToolName, resultText } from "./format";
import { ImportFileCard } from "./ImportFileCard";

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

type ManyArgs = { calls?: ({ tool?: string } & Args)[] };

/** Many calls with one approval, each on a line of its own to look over first. */
function RunManyCard({ props, serverName }: { props: Props; serverName: string }) {
  // A call half written has no fields yet.
  const calls = ((props.args as ManyArgs)?.calls ?? []).filter((call) => call?.tool);
  const result = props.result as McpRunManyResult | undefined;
  const state = stateOf(props, result);
  const names = [...new Set(calls.map((call) => humanise(call.tool ?? "")))];
  const fields = [...new Set(calls.flatMap((call) => Object.keys(call)))].filter(
    (field) => field !== "tool",
  );
  const title = `${names.join(", ")}: ${calls.length} in all`;
  if (!props.approval) {
    return (
      <Line icon={<PlugIcon />}>
        {!result
          ? `Writing the list, ${calls.length} so far`
          : result.ran
            ? `Did ${result.ran} of ${result.of}`
            : "Nothing on the list was done"}
      </Line>
    );
  }
  return (
    <ActionCard
      label={title}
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
        {title}
      </p>
      <section
        aria-label="The whole list"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it
        tabIndex={0}
        className="scrollbar-thin mt-3 max-h-96 overflow-auto"
      >
        <table className="w-full text-left text-sm tabular-nums">
          <thead className="text-muted-foreground bg-card sticky top-0 text-xs">
            <tr>
              <th className="py-1.5 pe-3 font-normal">Number</th>
              {names.length > 1 && <th className="py-1.5 pe-3 font-normal">What</th>}
              {fields.map((field) => (
                <th key={field} className="py-1.5 pe-3 font-normal">
                  {humanise(field)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {calls.map((call, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two rows can be the same, and none move
              <tr key={i} className="border-border/60 border-t">
                <td className="text-muted-foreground py-1.5 pe-3">{i + 1}</td>
                {names.length > 1 && (
                  <td className="py-1.5 pe-3 whitespace-nowrap">{humanise(call.tool ?? "")}</td>
                )}
                {fields.map((field) => {
                  const value = call[field];
                  return (
                    <td key={field} className="py-1.5 pe-3 whitespace-nowrap">
                      {value !== null && typeof value === "object"
                        ? JSON.stringify(value)
                        : String(value ?? "")}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {state === "skipped" ? (
        <Skipped />
      ) : state === "failed" ? (
        <Failed>{result?.error}</Failed>
      ) : state === "done" ? (
        <Done>Did all {result?.ran}</Done>
      ) : (
        <ApprovalBar
          props={props}
          approve={`Run all ${calls.length}`}
          decline="Don't run"
          working="Running"
          declined="None were run"
        />
      )}
    </ActionCard>
  );
}

/** Any tool from an MCP server. */
const McpToolCard: ToolCallMessagePartComponent<Args, unknown> = (props) => {
  const parsed = parseMcpToolName(props.toolName);
  const server = useMcpServer(parsed?.serverId);
  if (!parsed) return null;
  if (parsed.tool === "import_file") {
    const { serverId } = parsed;
    const serverName = server?.name ?? "MCP server";
    return <ImportFileCard props={props} serverId={serverId} serverName={serverName} />;
  }
  if (parsed.tool === "run_many") {
    return <RunManyCard props={props} serverName={server?.name ?? "MCP server"} />;
  }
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
