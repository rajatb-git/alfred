import type { PackagesListResult } from "@alfred/shared";
import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { PackageIcon } from "lucide-react";
import { Line, Problem, Waiting } from "@/features/tools/home/HomeCards";
import { PackageList } from "./PackageList";

/** packages_list: what's on its way, and what came. */
export const PackagesCard: ToolCallMessagePartComponent<
  Record<string, never>,
  PackagesListResult
> = ({ result, status }) => {
  const icon = <PackageIcon />;
  if (!result) {
    return (
      <Waiting icon={icon} status={status}>
        Looking for shipping emails
      </Waiting>
    );
  }
  if (result.error) return <Problem icon={icon}>{result.error}</Problem>;
  if (!result.packages.length) return <Line icon={icon}>No packages on their way</Line>;
  return (
    <section
      aria-label="Your packages"
      className="glass-strong border-glass-border my-2 rounded-2xl border px-4 pt-3.5 pb-3 sm:px-5"
    >
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        <PackageIcon className="size-3.5" />
        Your packages
      </p>
      {result.note && <p className="text-rose mt-2 text-sm">{result.note}</p>}
      <PackageList packages={result.packages} />
    </section>
  );
};
