import type { ShowFound } from "@alfred/shared";
import { useState } from "react";
import { cn } from "@/lib/utils";

/** Its poster, or its name on a card of its own when there is none. */
export function Poster({ show, className }: { show: ShowFound; className?: string }) {
  const [isMissing, setMissing] = useState(false);
  const shape = cn(
    "border-border/60 aspect-2/3 shrink-0 overflow-hidden rounded-lg border shadow-md",
    className,
  );
  if (!show.poster || isMissing) {
    return (
      <span
        aria-hidden
        className={cn(
          shape,
          "font-display text-muted-foreground from-plum to-card flex items-end bg-linear-to-b p-1.5 text-sm leading-none break-words",
        )}
      >
        {show.title}
      </span>
    );
  }
  return (
    <img
      src={`/api/shows/poster${show.poster}`}
      alt=""
      loading="lazy"
      className={cn(shape, "bg-muted object-cover")}
      onError={() => setMissing(true)}
    />
  );
}
