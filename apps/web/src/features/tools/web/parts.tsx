import type { ToolCallMessagePartProps } from "@assistant-ui/react";
import { ChevronDownIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Children, type ReactNode } from "react";
import { SourceIcon } from "@/components/assistant-ui/elements/sources.aui";
import { cn } from "@/lib/utils";

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** Favicons load through Alfred's server, so the browser never tells a third party what was cited. */
const faviconUrl = (domain: string) => `/api/favicon/${encodeURIComponent(domain)}`;

export function SiteIcon({ url, className }: { url: string; className?: string }) {
  return (
    <SourceIcon
      url={url}
      faviconUrl={faviconUrl}
      className={cn("size-4 rounded-[4px] text-[9px]", className)}
    />
  );
}

/** Up to four overlapping site icons, for a row's summary. */
export function IconStack({ urls }: { urls: string[] }) {
  if (!urls.length) return null;
  return (
    <span className="flex items-center -space-x-0.5">
      {urls.slice(0, 4).map((url, i) => (
        <span
          key={url}
          className="ring-background bg-background rounded-[5px] ring-2"
          style={{ zIndex: 4 - i }}
        >
          <SiteIcon url={url} className="size-3.5" />
        </span>
      ))}
    </span>
  );
}

/**
 * The one-line header every web tool trace shares: an icon, what happened, and a summary on the
 * right. It opens and closes the details below it.
 */
export function ToolRow({
  icon,
  children,
  trailing,
  open,
  onToggle,
  busy,
  disabled,
}: {
  icon: ReactNode;
  children: ReactNode;
  trailing?: ReactNode;
  open: boolean;
  onToggle: () => void;
  busy?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-expanded={disabled ? undefined : open}
      className={cn(
        "group/row text-muted-foreground flex w-full min-w-0 items-center gap-2.5 rounded-lg py-1.5 pe-1 text-start text-sm transition-colors",
        !disabled && "hover:text-foreground",
      )}
    >
      <span className="text-brass flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">
        {icon}
      </span>
      <span className={cn("min-w-0 flex-1 truncate", busy && "shimmer motion-reduce:animate-none")}>
        {children}
      </span>
      {trailing && <span className="flex shrink-0 items-center gap-2 text-xs">{trailing}</span>}
      {!disabled && (
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-4 shrink-0 opacity-60 transition-transform duration-200 motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      )}
    </button>
  );
}

/** One line with nothing to open. Not a disabled ToolRow, as a button can't hold links. */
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
    <div className="text-muted-foreground my-1 flex min-w-0 items-start gap-2.5 py-1.5 pe-1 text-sm">
      <span className="text-brass mt-0.5 flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">
        {icon}
      </span>
      <span className={cn("min-w-0 flex-1", busy && "shimmer motion-reduce:animate-none")}>
        {children}
      </span>
    </div>
  );
}

/** While a tool runs or waits its turn, or once it was stopped before it answered. */
export function Waiting({
  icon,
  status,
  children,
}: {
  icon: ReactNode;
  status: ToolCallMessagePartProps["status"];
  children: string;
}) {
  const stopped = status.type === "incomplete";
  // Of several actions, the next one starts only once the owner has answered the one before it.
  const isNext = status.type === "requires-action";
  if (stopped || isNext) {
    return (
      <Line icon={icon}>
        {stopped ? "Stopped" : "Next"}: {children.toLowerCase()}
      </Line>
    );
  }
  return (
    <Line icon={icon} busy>
      {children}
    </Line>
  );
}

/** What went wrong. After a line break, or in capitals before it, is what's only for the model. */
export function Problem({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <Line icon={icon}>
      <span className="text-rose">
        {Children.map(children, (part) =>
          typeof part === "string" ? part.replace(/^NOT [A-Z]+\. |\n[\s\S]*$/g, "") : part,
        )}
      </span>
    </Line>
  );
}

/** Details that grow open under a ToolRow. */
export function Reveal({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.22, ease: EASE_OUT }}
          className="overflow-hidden"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Items arrive one after another, so a list reads as it lands. */
export const staggerItem = (index: number) => ({
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0 },
  transition: { delay: Math.min(index, 10) * 0.045, duration: 0.24, ease: EASE_OUT },
});

/** A short quote of the query or title, kept on one line. */
export function Quoted({ children }: { children: ReactNode }) {
  return <span className="text-foreground">“{children}”</span>;
}
