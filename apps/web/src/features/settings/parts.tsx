import { ChevronDownIcon, ChevronRightIcon, LoaderIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Reveal } from "@/features/tools/web/parts";
import { useFocusOnClose } from "@/hooks/use-focus-on-close";
import { cn } from "@/lib/utils";

/** The title of a settings page, what it's for in a line, and the rest for whoever wants it. */
export function PageHeading({
  title,
  children,
  more,
}: {
  title: string;
  children?: ReactNode;
  more?: ReactNode;
}) {
  return (
    <>
      <h2 className="font-display text-foreground text-[1.75rem] leading-tight font-medium">
        {title}
      </h2>
      {children && (
        <p className="text-muted-foreground mt-1.5 max-w-prose text-sm leading-relaxed">
          {children}
        </p>
      )}
      {more && <More>{more}</More>}
    </>
  );
}

/** Details that stay out of the way until they're asked for. */
export function More({
  label = "How it works",
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  return (
    <details className="group mt-2 max-w-prose text-sm">
      <summary className="text-foreground/80 hover:text-foreground flex w-fit cursor-pointer list-none items-center gap-1 py-1 [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        {label}
      </summary>
      <div className="text-muted-foreground mt-1 space-y-2 leading-relaxed">{children}</div>
    </details>
  );
}

/** One thing to set up, as a row with how it stands that opens to its settings. */
export function Fold({
  title,
  status,
  isOn,
  children,
}: {
  title: string;
  status: string;
  isOn?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section className="border-border/70 border-b last:border-b-0">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="focus-visible:ring-ring flex min-h-15 w-full items-center gap-3 rounded-md py-2.5 text-left outline-none focus-visible:ring-2"
        >
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full",
              isOn ? "bg-verdigris" : "bg-muted-foreground/30",
            )}
          />
          <span className="min-w-0 flex-1">
            <span className="text-foreground block text-sm font-medium">{title}</span>
            <span className="text-muted-foreground block truncate text-sm font-normal">
              {status}
            </span>
          </span>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "text-muted-foreground size-4 shrink-0 transition-transform motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        </button>
      </h3>
      <Reveal open={open}>
        <div className="px-1 pt-0.5 pb-6 ps-5">{children}</div>
      </Reveal>
    </section>
  );
}

/** A form that stays closed until it's wanted. */
export function OpensForm({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useFocusOnClose<HTMLButtonElement>(open);
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) form.current?.querySelector("input")?.focus();
  }, [open]);
  if (open) {
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: it only hears Escape from the form inside
      <div
        ref={form}
        data-escape-cancels
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        className="page-in"
      >
        {children}
      </div>
    );
  }
  return (
    <Button ref={button} variant="outline" className="mt-3" onClick={() => setOpen(true)}>
      {label}
    </Button>
  );
}

export function Section({
  title,
  children,
  className,
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("mt-7", className)}>
      <h3 className="text-foreground text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/** A labelled form field; the label is tied to whatever control the children render. */
export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-foreground/90 text-sm font-normal">
        {label}
      </Label>
      {children(id)}
      {hint && <p className="text-muted-foreground text-xs leading-relaxed">{hint}</p>}
    </div>
  );
}

/** Submit and Cancel for the connection forms. */
export function FormButtons({
  busy,
  label,
  busyLabel = "Connecting",
  onCancel,
}: {
  busy: boolean;
  label: string;
  busyLabel?: string;
  onCancel: () => void;
}) {
  return (
    <div className="mt-4 flex items-center gap-2">
      <Button type="submit" disabled={busy}>
        {busy && <LoaderIcon className="animate-spin motion-reduce:animate-none" />}
        {busy ? busyLabel : label}
      </Button>
      <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
        Cancel
      </Button>
    </div>
  );
}

const DAY = 24 * 60 * 60 * 1000;

/** "just now", "5 minutes ago", "yesterday", "3 days ago", else a date like "3 Dec". */
export function timeAgo(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const minutes = Math.round((now - then) / 60_000);
  if (minutes < 2) return "just now";
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "an hour ago" : `${hours} hours ago`;
  const days = Math.floor((now - then) / DAY);
  if (days <= 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return shortDate(iso, now);
}

/** "3 Dec", with the year only when it isn't this year. */
export function shortDate(iso: string, now = Date.now()): string {
  const date = new Date(iso);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}
