import type { SystemLive } from "@alfred/shared";
import { useQuery } from "@tanstack/react-query";
import { ChevronUpIcon, XIcon } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { openSettings } from "@/features/settings/route";
import { fileSize } from "@/features/tools/google/format";
import { api } from "@/lib/api";
import { useDebug } from "@/stores/debug";

const HISTORY = 40;

/** A line through the last few processor readings, 0 to 100 from bottom to top. */
function Sparkline({ values }: { values: number[] }) {
  const step = 100 / (HISTORY - 1);
  const start = HISTORY - values.length;
  const points = values.map((v, i) => `${(start + i) * step},${30 - (v / 100) * 30}`).join(" ");
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-7 w-full" aria-hidden>
      <polyline
        points={points}
        fill="none"
        stroke="var(--brass)"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** Debug mode's small floating panel: the container's use, every few seconds. */
export function DebugPanel() {
  const { on, setOn, folded, setFolded } = useDebug();
  const live = useQuery({
    queryKey: ["system-live"],
    queryFn: () => api<SystemLive>("/api/system/live"),
    refetchInterval: 3000,
    enabled: on,
  });
  const [cpu, setCpu] = useState<number[]>([]);
  useEffect(() => {
    const percent = live.data?.cpu.percent;
    if (percent !== undefined) setCpu((list) => [...list, percent].slice(-HISTORY));
  }, [live.data]);

  if (!on) return null;
  const data = live.data;
  if (folded) {
    // One small line at the corner, so it doesn't sit over a reply or its buttons.
    return (
      <Button
        variant="outline"
        size="sm"
        aria-label="Show live use"
        className="bg-popover/85 fixed top-14 right-3 z-40 h-7 px-2.5 text-xs tabular-nums shadow-sm backdrop-blur-md"
        onClick={() => setFolded(false)}
      >
        {data ? `${data.cpu.percent}%, ${fileSize(data.memory.used)}` : "Live use"}
      </Button>
    );
  }
  return (
    <motion.aside
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      aria-label="Live use"
      className="border-border bg-popover/85 text-popover-foreground fixed top-14 right-3 z-40 w-56 rounded-xl border p-3 text-xs shadow-lg backdrop-blur-md"
    >
      <div className="flex items-center justify-between">
        <Button
          variant="link"
          className="text-foreground h-auto p-0 text-xs font-semibold"
          onClick={() => openSettings("infrastructure")}
        >
          Live use
        </Button>
        <div className="flex">
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label="Fold the panel"
            onClick={() => setFolded(true)}
          >
            <ChevronUpIcon className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label="Turn off debug mode"
            onClick={() => setOn(false)}
          >
            <XIcon className="size-4" />
          </Button>
        </div>
      </div>
      {!data ? (
        <p className="text-muted-foreground mt-2">
          {live.isError ? "Couldn't measure." : "Measuring"}
        </p>
      ) : (
        <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 tabular-nums">
          <dt className="text-muted-foreground">Processor</dt>
          <dd className="text-right">{data.cpu.percent}%</dd>
          <dd className="col-span-2">
            <Sparkline values={cpu} />
          </dd>
          <dt className="text-muted-foreground">Memory</dt>
          <dd className="text-right">
            {fileSize(data.memory.used)} of {fileSize(data.memory.total)}
          </dd>
          <dt className="text-muted-foreground">Alfred</dt>
          <dd className="text-right">
            {fileSize(data.alfred.memory)}, {data.alfred.cpuPercent}%
          </dd>
          <dt className="text-muted-foreground">Ollama</dt>
          <dd className="text-right [overflow-wrap:anywhere]">
            {!data.ollama.reachable
              ? "Not reachable"
              : data.ollama.loaded.map((model) => model.name).join(", ") || "Nothing loaded"}
          </dd>
        </dl>
      )}
    </motion.aside>
  );
}
