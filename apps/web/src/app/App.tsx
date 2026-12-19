import { PanelLeftIcon } from "lucide-react";
import { MotionConfig } from "motion/react";
import { useState } from "react";
import { Thread, type ThreadComponents } from "@/components/assistant-ui/elements/thread.aui";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthGate } from "@/features/auth/AuthGate";
import { ComposerControls } from "@/features/composer/ComposerControls";
import { ComposerPopovers } from "@/features/composer/ComposerPopovers";
import { WindowDropZone } from "@/features/composer/WindowDropZone";
import { useMcpServers } from "@/features/connections/queries";
import { MessageTiming } from "@/features/messages/MessageTiming";
import { SettingsSheet } from "@/features/settings/SettingsSheet";
import { isMcpToolName } from "@/features/tools/mcp/home";
import { AlfredToolFallback } from "@/features/tools/mcp/McpToolCard";
import { SuggestionIcon } from "@/features/welcome/SuggestionIcon";
import { Welcome } from "@/features/welcome/Welcome";
import { AlfredRuntimeProvider } from "@/runtime/AlfredRuntimeProvider";
import { useAppearanceStore, useApplyAppearance } from "@/stores/appearance";
import { Sidebar } from "./Sidebar";

const THREAD_COMPONENTS: ThreadComponents = {
  ToolFallback: AlfredToolFallback,
  standaloneTool: isMcpToolName,
  ComposerExtra: ComposerControls,
  ComposerPopovers,
  Welcome,
  SuggestionIcon,
  MessageFooterExtra: MessageTiming,
  composerPlaceholder: "Message Alfred, or type / for shortcuts",
};

function Shell() {
  const [open, setOpen] = useState(false);
  // Loaded up front: each chat request says which connected servers Alfred may use.
  useMcpServers();
  return (
    <AlfredRuntimeProvider>
      <div className="study-backdrop" />
      <WindowDropZone />
      <SettingsSheet />
      <div className="flex h-dvh overflow-hidden">
        <aside className="glass hidden w-72 shrink-0 border-y-0 border-l-0 md:block">
          <Sidebar />
        </aside>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="left" className="glass-strong w-72 p-0">
            <SheetTitle className="sr-only">Chats</SheetTitle>
            <Sidebar />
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
          <div className="min-h-0 flex-1">
            <Thread components={THREAD_COMPONENTS} />
          </div>
        </main>
      </div>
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
