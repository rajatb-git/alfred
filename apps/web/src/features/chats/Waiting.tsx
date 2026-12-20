import { useAuiState } from "@assistant-ui/react";
import { useEffect, useState } from "react";
import { useCurrentModel } from "@/features/models/useModels";

/** How long a reply can show nothing before the dot says what it's waiting for. */
const SAY_AFTER_S = 3;
/** How long before it explains that a model may be loading. */
const EXPLAIN_AFTER_S = 15;

/**
 * Stands in for a reply that has nothing to show yet: a dot, and after a few seconds which
 * model it's waiting for and how long it has been.
 */
export function Waiting() {
  const empty = useAuiState((s) => s.message.parts.length === 0);
  const model = useCurrentModel();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, []);

  const dot = (
    <span aria-hidden className="animate-pulse font-sans motion-reduce:animate-none">
      {"●"}
    </span>
  );
  if (!empty || seconds < SAY_AFTER_S) {
    return (
      <span
        role="status"
        data-slot="aui_assistant-message-indicator"
        aria-label="Alfred is working"
      >
        {dot}
      </span>
    );
  }
  return (
    <div role="status" className="text-muted-foreground text-sm">
      <p className="flex items-center gap-2">
        {dot}
        <span>
          Waiting for {model?.name ?? "the model"} to answer, {seconds} s
        </span>
      </p>
      {seconds >= EXPLAIN_AFTER_S && (
        <p className="mt-1 ps-5">
          A model that hasn't been used for a while loads into memory first, which can take a
          minute.
        </p>
      )}
    </div>
  );
}
