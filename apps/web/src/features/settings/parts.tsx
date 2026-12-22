import { LoaderIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** The title and one-paragraph introduction at the top of a settings page. */
export function PageHeading({ title, children }: { title: string; children?: ReactNode }) {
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
    </>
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
