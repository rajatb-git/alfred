import { useAui, useAuiState } from "@assistant-ui/react";
import { PanelLeftIcon } from "lucide-react";
import { MotionConfig, motion } from "motion/react";
import { useState } from "react";
import { Thread, type ThreadComponents } from "@/components/assistant-ui/elements/thread.aui";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthGate } from "@/features/auth/AuthGate";
import { BriefPage } from "@/features/brief/BriefPage";
import { useFreshStart } from "@/features/chats/address";
import { StillWriting } from "@/features/chats/running";
import { StuckReply, Waiting } from "@/features/chats/Waiting";
import { CommandPalette } from "@/features/command/CommandPalette";
import { formatShortcut } from "@/features/command/shortcuts";
import { useShortcuts } from "@/features/command/useShortcuts";
import { ComposerControls } from "@/features/composer/ComposerControls";
import { ComposerPopovers } from "@/features/composer/ComposerPopovers";
import { useLaunchAction } from "@/features/composer/launch";
import { WindowDropZone } from "@/features/composer/WindowDropZone";
import { useMcpServers } from "@/features/connections/queries";
import { MessageTiming } from "@/features/messages/MessageTiming";
import { useModelFollowsChat } from "@/features/models/useModelFollowsChat";
import { MoneyPage } from "@/features/money/MoneyPage";
import { SettingsSheet } from "@/features/settings/SettingsSheet";
import { ShowsPage } from "@/features/shows/ShowsPage";
import { DebugPanel } from "@/features/system/DebugPanel";
import { canTalk } from "@/features/talk/speech";
import { TalkButton, TalkView } from "@/features/talk/TalkView";
import { isMcpToolName } from "@/features/tools/mcp/format";
import { AlfredToolFallback } from "@/features/tools/mcp/McpToolCard";
import { showChat, useTripsRoute } from "@/features/trips/route";
import { TripsView } from "@/features/trips/TripsView";
import { SuggestionIcon } from "@/features/welcome/SuggestionIcon";
import { Welcome } from "@/features/welcome/Welcome";
import { useBackCloses } from "@/hooks/use-back-closes";
import { AlfredRuntimeProvider } from "@/runtime/AlfredRuntimeProvider";
import { useAppearanceStore, useApplyAppearance } from "@/stores/appearance";
import { useUi } from "@/stores/ui";
import { Sidebar } from "./Sidebar";

const THREAD_COMPONENTS: ThreadComponents = {
  ToolFallback: AlfredToolFallback,
  standaloneTool: isMcpToolName,
  ComposerExtra: ComposerControls,
  ComposerPopovers,
  TalkButton: canTalk() ? TalkButton : undefined,
  Welcome,
  SuggestionIcon,
  MessageFooterExtra: MessageTiming,
  AfterMessages: () => (
    <>
      <StillWriting />
      <StuckReply />
    </>
  ),
  Indicator: Waiting,
  composerPlaceholder: "Message Alfred, or type / for shortcuts",
};

function Layout() {
  const [open, setOpen] = useState(false);
  const sidebarHidden = useUi((st) => st.sidebarHidden);
  const toggleSidebar = useUi((st) => st.toggleSidebar);
  const isTalking = useUi((st) => st.isTalking);
  const trips = useTripsRoute();
  const working = useAuiState((s) => s.thread.isRunning);
  useBackCloses(open, () => setOpen(false));
  useShortcuts();
  useModelFollowsChat();
  useLaunchAction();
  const aui = useAui();
  const waitsForOk = useAuiState(
    (s) => s.thread.messages.at(-1)?.status?.type === "requires-action",
  );
  useFreshStart(() => {
    // Not in the middle of something: talking out loud, a reply that's still being written, or an
    // email that waits for Send.
    if (isTalking || working || waitsForOk) return;
    showChat();
    void aui.threads.switchToNewThread();
  });
  return (
    <>
      <div className="study-backdrop" data-busy={working} />
      <WindowDropZone />
      <SettingsSheet />
      <CommandPalette />
      <DebugPanel />
      {isTalking && <TalkView />}
      <div className="flex h-dvh overflow-hidden">
        <motion.aside
          initial={false}
          animate={{ width: sidebarHidden ? 0 : 288 }}
          transition={{ type: "spring", stiffness: 420, damping: 40 }}
          className="glass hidden shrink-0 overflow-hidden border-y-0 border-l-0 md:block"
          aria-hidden={sidebarHidden || undefined}
          inert={sidebarHidden}
        >
          <div className="h-full w-72">
            <Sidebar onHide={toggleSidebar} />
          </div>
        </motion.aside>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="left" className="glass-strong w-72 p-0">
            <SheetTitle className="sr-only">Chats</SheetTitle>
            <Sidebar onNavigate={() => setOpen(false)} />
          </SheetContent>
        </Sheet>
        <main className="relative flex min-w-0 flex-1 flex-col">
          <header className="flex h-12 shrink-0 items-center gap-2 px-3 md:hidden">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Open chats"
              onClick={() => setOpen(true)}
            >
              <PanelLeftIcon />
            </Button>
          </header>
          {sidebarHidden && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Show chats"
              title={`Show chats (${formatShortcut("sidebar")})`}
              onClick={toggleSidebar}
              className="text-muted-foreground absolute top-3 left-3 z-10 hidden md:inline-flex"
            >
              <PanelLeftIcon />
            </Button>
          )}
          {trips && (
            // Each page comes in anew.
            <div key={JSON.stringify(trips)} className="page-in min-h-0 flex-1">
              {trips.brief ? (
                <BriefPage />
              ) : trips.money ? (
                <MoneyPage />
              ) : trips.shows ? (
                <ShowsPage />
              ) : (
                <TripsView id={trips.id} today={trips.today} />
              )}
            </div>
          )}
          {/* Only hidden, so a reply goes on being written behind a trip's page. */}
          <div className={trips ? "hidden" : "page-in min-h-0 flex-1"}>
            <Thread components={THREAD_COMPONENTS} />
          </div>
        </main>
      </div>
    </>
  );
}

function Shell() {
  // Loaded up front: each chat request says which connected servers Alfred may use.
  useMcpServers();
  return (
    <AlfredRuntimeProvider>
      <Layout />
    </AlfredRuntimeProvider>
  );
}

export function App() {
  useApplyAppearance();
  const reduceMotion = useAppearanceStore((s) => s.reduceMotion);
  return (
    <MotionConfig reducedMotion={reduceMotion ? "always" : "user"}>
      <TooltipProvider delayDuration={300}>
        <AuthGate>
          <Shell />
        </AuthGate>
        <Toaster position="top-center" />
      </TooltipProvider>
    </MotionConfig>
  );
}
