import type { AlfredMessageMetadata } from "@alfred/shared";
import { useAuiState } from "@assistant-ui/react";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { modelLabel } from "@/features/models/format";
import { useModels } from "@/features/models/useModels";
import { replyTiming } from "./meta";

/** The model and pace under a finished reply, with the token counts on hover or focus. */
export function MessageTiming() {
  const meta = useAuiState((s) => s.message.metadata.custom) as AlfredMessageMetadata | undefined;
  const { data } = useModels();
  const timing = replyTiming(meta);
  if (!timing) return null;
  const model = data?.models.find((m) => m.id === meta?.modelId);
  const name = model ? modelLabel(model) : meta?.modelId?.replace(/:latest$/, "");
  return (
    <HoverCard openDelay={250} closeDelay={80}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          className="text-muted-foreground/80 hover:text-foreground focus-visible:ring-ring/50 ms-1.5 rounded-md px-1 text-xs tabular-nums outline-none focus-visible:ring-1"
        >
          {name ? `${name}, ${timing.summary}` : timing.summary}
        </button>
      </HoverCardTrigger>
      <HoverCardContent side="top" align="start" className="w-60 p-3 text-sm">
        {name && <p className="text-foreground mb-2 font-medium">{name}</p>}
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
          {timing.details.map((d) => (
            <div key={d.label} className="contents">
              <dt className="text-muted-foreground">{d.label}</dt>
              <dd className="text-foreground text-end tabular-nums">{d.value}</dd>
            </div>
          ))}
        </dl>
      </HoverCardContent>
    </HoverCard>
  );
}
