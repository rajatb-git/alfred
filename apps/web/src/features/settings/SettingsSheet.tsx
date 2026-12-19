import { useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { useEffect } from "react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { AccountsSettings } from "./AccountsSettings";
import { ConnectionsSettings } from "./ConnectionsSettings";
import {
  closeSettings,
  openSettings,
  SETTINGS_SECTIONS,
  type SettingsSection,
  useSettingsRoute,
} from "./route";

const SECTION_NAMES: Record<SettingsSection, string> = {
  accounts: "Google accounts",
  connections: "Connections",
};

/**
 * Says how connecting a Google account went. Google's sign-in comes back to
 * /settings/accounts with ?connected= or ?error=, which are dropped once read.
 */
function useConnectResult() {
  const client = useQueryClient();
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    const error = params.get("error");
    if (!connected && !error) return;
    if (connected) toast.success(`Connected ${connected}`);
    if (error) toast.error(error, { duration: 12_000 });
    void client.invalidateQueries({ queryKey: queryKeys.google });
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, [client]);
}

export function SettingsSheet() {
  const section = useSettingsRoute();
  useConnectResult();
  return (
    <Sheet open={section !== null} onOpenChange={(open) => !open && closeSettings()}>
      <SheetContent
        side="right"
        className="glass-strong w-full gap-0 border-glass-border p-0 outline-none sm:max-w-xl"
        // Focus the panel, not its close button, so opening doesn't ring the corner.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        <div className="border-border/70 border-b px-6 pt-5">
          <SheetTitle className="text-muted-foreground text-sm font-medium">Settings</SheetTitle>
          <SheetDescription className="sr-only">
            Connect accounts and change how Alfred works.
          </SheetDescription>
          <nav aria-label="Settings pages" className="-mb-px mt-3 flex gap-5">
            {SETTINGS_SECTIONS.map((id) => (
              <button
                key={id}
                type="button"
                aria-current={section === id ? "page" : undefined}
                onClick={() => openSettings(id)}
                className={cn(
                  "relative pb-3 text-sm transition-colors",
                  section === id
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {SECTION_NAMES[id]}
                {section === id && (
                  <motion.span
                    layoutId="settings-tab"
                    aria-hidden
                    className="bg-brass absolute inset-x-0 bottom-0 h-px"
                    transition={{ type: "spring", stiffness: 500, damping: 40 }}
                  />
                )}
              </button>
            ))}
          </nav>
        </div>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-6 pt-6 pb-10">
          {section === "accounts" && <AccountsSettings />}
          {section === "connections" && <ConnectionsSettings />}
        </div>
      </SheetContent>
    </Sheet>
  );
}
