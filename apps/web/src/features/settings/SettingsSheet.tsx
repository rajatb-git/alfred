import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { queryKeys } from "@/lib/query";
import { AccountsSettings } from "./AccountsSettings";
import { closeSettings, useSettingsRoute } from "./route";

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
        <div className="border-border/70 flex items-baseline gap-3 border-b px-6 pt-5 pb-4">
          <SheetTitle className="text-muted-foreground text-sm font-medium">Settings</SheetTitle>
          <SheetDescription className="sr-only">
            Connect accounts and change how Alfred works.
          </SheetDescription>
        </div>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-6 pt-6 pb-10">
          {section === "accounts" && <AccountsSettings />}
        </div>
      </SheetContent>
    </Sheet>
  );
}
