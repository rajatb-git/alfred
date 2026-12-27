import { useQueryClient } from "@tanstack/react-query";
import {
  BellIcon,
  BookmarkIcon,
  BookOpenTextIcon,
  CalendarClockIcon,
  CpuIcon,
  FileTextIcon,
  InfoIcon,
  KeyRoundIcon,
  type LucideIcon,
  MailQuestionIcon,
  PackageIcon,
  PaletteIcon,
  PlugIcon,
  ReceiptTextIcon,
  ServerIcon,
  Undo2Icon,
  UserRoundIcon,
  WalletIcon,
} from "lucide-react";
import { motion } from "motion/react";
import { type ComponentType, useEffect } from "react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { focusComposerEnd } from "@/features/composer/ComposerPopovers";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { AboutSettings } from "./AboutSettings";
import { AccountsSettings } from "./AccountsSettings";
import { AppearanceSettings } from "./AppearanceSettings";
import { BillsSettings } from "./BillsSettings";
import { ConnectionsSettings } from "./ConnectionsSettings";
import { InfrastructureSettings } from "./InfrastructureSettings";
import { ManualsSettings } from "./ManualsSettings";
import { MemorySettings } from "./MemorySettings";
import { ModelsSettings } from "./ModelsSettings";
import { NotificationsSettings } from "./NotificationsSettings";
import { PackagesSettings } from "./PackagesSettings";
import { RepliesSettings } from "./RepliesSettings";
import { ReturnsSettings } from "./ReturnsSettings";
import {
  closeSettings,
  openSettings,
  SETTINGS_SECTIONS,
  type SettingsSection,
  useSettingsRoute,
} from "./route";
import { SchedulesSettings } from "./SchedulesSettings";
import { SignInSettings } from "./SignInSettings";
import { SpendingSettings } from "./SpendingSettings";
import { TaxSettings } from "./TaxSettings";

/** Each settings page: its name in the menu, its icon and what it shows. */
const PAGES: Record<SettingsSection, { name: string; Icon: LucideIcon; Page: ComponentType }> = {
  accounts: { name: "Accounts", Icon: UserRoundIcon, Page: AccountsSettings },
  connections: { name: "Connections", Icon: PlugIcon, Page: ConnectionsSettings },
  notifications: { name: "Notifications", Icon: BellIcon, Page: NotificationsSettings },
  schedules: { name: "Reminders and schedules", Icon: CalendarClockIcon, Page: SchedulesSettings },
  packages: { name: "Packages", Icon: PackageIcon, Page: PackagesSettings },
  bills: { name: "Bills", Icon: ReceiptTextIcon, Page: BillsSettings },
  spending: { name: "Spending", Icon: WalletIcon, Page: SpendingSettings },
  returns: { name: "Returns", Icon: Undo2Icon, Page: ReturnsSettings },
  tax: { name: "Tax forms", Icon: FileTextIcon, Page: TaxSettings },
  replies: { name: "Unanswered email", Icon: MailQuestionIcon, Page: RepliesSettings },
  manuals: { name: "Manuals and upkeep", Icon: BookOpenTextIcon, Page: ManualsSettings },
  models: { name: "Models", Icon: CpuIcon, Page: ModelsSettings },
  memory: { name: "Memory", Icon: BookmarkIcon, Page: MemorySettings },
  appearance: { name: "Appearance", Icon: PaletteIcon, Page: AppearanceSettings },
  "sign-in": { name: "Sign-in", Icon: KeyRoundIcon, Page: SignInSettings },
  infrastructure: { name: "Infrastructure", Icon: ServerIcon, Page: InfrastructureSettings },
  about: { name: "About", Icon: InfoIcon, Page: AboutSettings },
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
  const section = useSettingsRoute();
  const Page = section ? PAGES[section].Page : null;
  useConnectResult();
  return (
    <Sheet open={section !== null} onOpenChange={(open) => !open && closeSettings()}>
      <SheetContent
        side="right"
        className="glass-strong w-full gap-0 border-glass-border p-0 outline-none sm:max-w-xl md:max-w-3xl"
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
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        <div className="border-border/70 border-b px-6 py-4">
          <SheetTitle className="text-muted-foreground text-sm font-medium">Settings</SheetTitle>
          <SheetDescription className="sr-only">
            Connect accounts and change how Alfred works.
          </SheetDescription>
        </div>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* A row that scrolls sideways on phones, a column down the side on wider screens. */}
          <nav
            aria-label="Settings pages"
            className="border-border/70 flex [scrollbar-width:none] shrink-0 gap-1 overflow-x-auto border-b px-4 py-2 md:w-58 md:flex-col md:overflow-y-auto md:border-e md:border-b-0 md:px-3 md:py-4"
          >
            {SETTINGS_SECTIONS.map((id) => {
              const { name, Icon } = PAGES[id];
              const active = section === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => openSettings(id)}
                  className={cn(
                    "focus-visible:ring-ring relative flex shrink-0 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm whitespace-nowrap outline-none transition-colors focus-visible:ring-2",
                    active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="settings-page"
                      aria-hidden
                      className="bg-accent absolute inset-0 rounded-md"
                      transition={{ type: "spring", stiffness: 500, damping: 40 }}
                    />
                  )}
                  <Icon
                    aria-hidden
                    className={cn("relative size-4 shrink-0", active && "text-brass")}
                  />
                  <span className="relative">{name}</span>
                </button>
              );
            })}
          </nav>
          <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-6 pt-6 pb-10">
            {Page && <Page />}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
