import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeftIcon } from "lucide-react";
import { type ComponentType, useEffect, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { focusComposerEnd } from "@/features/composer/ComposerPopovers";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { AboutSettings } from "./AboutSettings";
import { AccountsSettings } from "./AccountsSettings";
import { AppearanceSettings } from "./AppearanceSettings";
import { BillsSettings } from "./BillsSettings";
import { ConnectionsSettings } from "./ConnectionsSettings";
import { HabitsSettings } from "./HabitsSettings";
import { InfrastructureSettings } from "./InfrastructureSettings";
import { ManualsSettings } from "./ManualsSettings";
import { MemorySettings } from "./MemorySettings";
import { ModelsSettings } from "./ModelsSettings";
import { NotificationsSettings } from "./NotificationsSettings";
import { PackagesSettings } from "./PackagesSettings";
import { RepliesSettings } from "./RepliesSettings";
import { ReturnsSettings } from "./ReturnsSettings";
import { backToSettings, closeSettings, type SettingsSection, useSettingsRoute } from "./route";
import { SchedulesSettings } from "./SchedulesSettings";
import { SettingsList } from "./SettingsList";
import { SignInSettings } from "./SignInSettings";
import { SpendingSettings } from "./SpendingSettings";
import { TaxSettings } from "./TaxSettings";

const CONTENT: Record<SettingsSection, ComponentType> = {
  accounts: AccountsSettings,
  connections: ConnectionsSettings,
  notifications: NotificationsSettings,
  replies: RepliesSettings,
  schedules: SchedulesSettings,
  packages: PackagesSettings,
  returns: ReturnsSettings,
  bills: BillsSettings,
  spending: SpendingSettings,
  tax: TaxSettings,
  manuals: ManualsSettings,
  habits: HabitsSettings,
  models: ModelsSettings,
  memory: MemorySettings,
  appearance: AppearanceSettings,
  "sign-in": SignInSettings,
  infrastructure: InfrastructureSettings,
  about: AboutSettings,
};

/**
 * Says how connecting a Google account, or signing in to an MCP server, went. Those sign-ins
 * come back to /settings/accounts with ?connected=, or /settings/connections with ?signedIn=,
 * or either with ?error=. They're dropped once read.
 */
function useConnectResult() {
  const client = useQueryClient();
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    const signedIn = params.get("signedIn");
    const error = params.get("error");
    if (!connected && !signedIn && !error) return;
    if (connected) toast.success(`Connected ${connected}`);
    if (signedIn) toast.success(`Signed in to ${signedIn}`);
    if (error) toast.error(error, { duration: 12_000 });
    void client.invalidateQueries({ queryKey: queryKeys.google });
    void client.invalidateQueries({ queryKey: queryKeys.mcp });
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, [client]);
}

export function SettingsSheet() {
  const client = useQueryClient();
  const route = useSettingsRoute();
  const isList = route === "index";
  const Page = route && CONTENT[route === "index" ? "accounts" : route];
  const scroller = useRef<HTMLDivElement>(null);
  useConnectResult();
  // Each page starts at its top, wherever the last one was scrolled to.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it's the change of page that matters
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [route]);
  return (
    <Sheet open={route !== null} onOpenChange={(open) => !open && closeSettings()}>
      <SheetContent
        side="right"
        className="glass-strong w-full gap-0 border-glass-border p-0 outline-none sm:max-w-none md:max-w-4xl"
        // Focus the panel, not its close button, so opening doesn't ring the corner.
        // Clicking a toast, such as its Undo, shouldn't close settings.
        onInteractOutside={(event) => {
          if ((event.target as Element | null)?.closest("[data-sonner-toaster]")) {
            event.preventDefault();
          }
        }}
        // Escape in a form that can be cancelled closes the form, which listens for it, not settings.
        onEscapeKeyDown={(event) => {
          if ((event.target as Element | null)?.closest("[data-escape-cancels]")) {
            event.preventDefault();
          }
        }}
        // Settings opens from many places, so closing goes back to the message box.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusComposerEnd();
          // Today and the week in money may be behind them, showing what was just changed here.
          void client.invalidateQueries({ queryKey: queryKeys.brief });
          void client.invalidateQueries({ queryKey: queryKeys.money });
          void client.invalidateQueries({ queryKey: queryKeys.watching });
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        <div className="border-border/70 flex h-14 shrink-0 items-center border-b px-4 md:px-6">
          {!isList && (
            <Button
              variant="ghost"
              className="-ms-2 h-11 gap-1 px-2 text-base font-medium md:hidden"
              onClick={backToSettings}
            >
              <ChevronLeftIcon className="size-5" />
              All settings
            </Button>
          )}
          <SheetTitle
            className={cn("text-lg font-medium md:text-base", !isList && "max-md:sr-only")}
          >
            Settings
          </SheetTitle>
          <SheetDescription className="sr-only">
            Connect accounts and change how Alfred works.
          </SheetDescription>
        </div>
        <div className="flex min-h-0 flex-1">
          {route && <SettingsList route={route} />}
          <div
            ref={scroller}
            className={cn(
              "scrollbar-thin min-h-0 min-w-0 flex-1 overflow-y-auto px-5 pt-6 pb-16 md:block md:px-8 md:pb-10",
              isList && "hidden",
            )}
          >
            {Page && (
              <div key={route} className="page-in page-in-right">
                <Page />
              </div>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
