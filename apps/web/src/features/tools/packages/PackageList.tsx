import type { PackageRecord } from "@alfred/shared";
import { PackageCheckIcon, PackageIcon, TruckIcon } from "lucide-react";
import type { ReactNode } from "react";
import { gmailThreadUrl } from "@/features/tools/google/format";
import { useLivelyList } from "@/hooks/use-lively-list";

const STATUS: Record<PackageRecord["status"], string> = {
  ordered: "Ordered",
  shipped: "On its way",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  delayed: "Delayed",
};

const dayName = (date: Date) =>
  date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

/** "Out for delivery, due today", "On its way, due Thu, 24 Dec", "Delivered Mon, 21 Dec". */
export function packageLine(item: PackageRecord, now = new Date()): string {
  const words = STATUS[item.status];
  if (item.status === "delivered") return `${words} ${dayName(new Date(item.updatedAt))}`;
  if (!item.expected) return words;
  // Midday, so the day is the same in any time zone's clock.
  const due = new Date(`${item.expected}T12:00:00`);
  const days = Math.round((due.getTime() - new Date(now).setHours(12, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `${words}, due today`;
  if (days === 1) return `${words}, due tomorrow`;
  return `${words}, ${days < 0 ? "was due" : "due"} ${dayName(due)}`;
}

/** The parcels, each opening the newest email about it. */
export function PackageList({
  packages,
  action,
}: {
  packages: PackageRecord[];
  action?: (item: PackageRecord) => ReactNode;
}) {
  const rows = useLivelyList();
  return (
    <ul ref={rows} className="mt-2">
      {packages.map((item) => {
        const Icon =
          item.status === "delivered"
            ? PackageCheckIcon
            : item.status === "out_for_delivery"
              ? TruckIcon
              : PackageIcon;
        const numbers = [item.carrier, item.tracking && `tracking ${item.tracking}`];
        return (
          <li
            key={item.id}
            className="border-border/70 flex items-start gap-3 border-b py-2.5 last:border-b-0"
          >
            <Icon aria-hidden className="text-brass mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 flex-1 text-sm">
              <a
                href={gmailThreadUrl(item.account, item.threadId)}
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground underline-offset-4 hover:underline"
              >
                {item.items ? `${item.sender}: ${item.items}` : item.sender}
              </a>
              <p className="text-muted-foreground">{packageLine(item)}</p>
              {numbers.some(Boolean) && (
                <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
                  {numbers.filter(Boolean).join(", ")}
                </p>
              )}
            </div>
            {action?.(item)}
          </li>
        );
      })}
    </ul>
  );
}
