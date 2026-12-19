import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

export type OrbState = "idle" | "thinking" | "answering";

export function LampOrb({
  state = "idle",
  size = 56,
  className,
  label,
}: {
  state?: OrbState;
  size?: number;
  className?: string;
  label?: string;
}) {
  return (
    <span
      className={cn("lamp-orb", className)}
      data-state={state}
      style={{ "--orb-size": `${size}px` } as CSSProperties}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <span className="lamp-orb__glow" />
      <span className="lamp-orb__core">
        <span className="lamp-orb__swirl" />
      </span>
      <span className="lamp-orb__ring" />
      <span className="lamp-orb__ring" />
      <span className="lamp-orb__ring" />
    </span>
  );
}
