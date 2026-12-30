import { useAuiEvent } from "@assistant-ui/react";
import {
  ClapperboardIcon,
  LogOutIcon,
  LuggageIcon,
  PanelLeftCloseIcon,
  SearchIcon,
  SettingsIcon,
  SunriseIcon,
} from "lucide-react";
import { AlfredMark } from "@/components/alfred/AlfredMark";
import { ThreadList } from "@/components/assistant-ui/elements/thread-list.aui";
import { Button } from "@/components/ui/button";
import { signOut } from "@/features/auth/useAuth";
import { formatShortcut } from "@/features/command/shortcuts";
import { openSettings } from "@/features/settings/route";
import { openBrief, openShows, openTrips, showChat } from "@/features/trips/route";
import { useUi } from "@/stores/ui";

export function Sidebar({ onHide, onNavigate }: { onHide?: () => void; onNavigate?: () => void }) {
  const openPalette = useUi((s) => s.setPaletteOpen);
  // On phones the list is a sheet: picking a chat closes it.
  useAuiEvent("threads.selectionChanged", () => onNavigate?.());
  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <div className="flex items-center gap-3 px-2 pt-1 pb-2">
        <AlfredMark size={28} />
        <span className="font-display flex-1 text-2xl font-medium tracking-tight">Alfred</span>
        {onHide && (
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground size-8"
            aria-label="Hide chats"
            title={`Hide chats (${formatShortcut("sidebar")})`}
            onClick={onHide}
          >
            <PanelLeftCloseIcon />
          </Button>
        )}
      </div>
      {/* Tapping the chat that's already open changes nothing, so the event above won't close
          the sheet: a tap on any chat does. The chats are buttons, so keys work too. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: it only hears clicks from the buttons inside */}
      <div
        className="scrollbar-thin min-h-0 flex-1 overflow-y-auto"
        onClick={(event) => {
          const target = event.target as Element;
          const chat =
            '[data-slot="aui_thread-list-item-trigger"], [data-slot="aui_thread-list-new"]';
          if (!target.closest(chat)) return;
          showChat();
          onNavigate?.();
        }}
      >
        <ThreadList />
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground -mb-2 justify-start"
        onClick={() => {
          onNavigate?.();
          openBrief();
        }}
      >
        <SunriseIcon />
        Today
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground justify-start"
        onClick={() => {
          onNavigate?.();
          openTrips();
        }}
      >
        <LuggageIcon />
        Trips
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground -mt-2 justify-start"
        onClick={() => {
          onNavigate?.();
          openShows();
        }}
      >
        <ClapperboardIcon />
        What to watch
      </Button>
      <div className="flex items-center gap-1 border-t border-sidebar-border pt-3">
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          onClick={() => {
            onNavigate?.();
            openSettings();
          }}
        >
          <SettingsIcon />
          Settings
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground ms-auto gap-1.5"
          aria-label="Search chats and commands"
          onClick={() => {
            onNavigate?.();
            openPalette(true);
          }}
        >
          <SearchIcon />
          {/* A phone has no keyboard shortcut to show. */}
          <kbd className="font-sans text-xs pointer-coarse:hidden">{formatShortcut("palette")}</kbd>
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="text-muted-foreground size-8 pointer-coarse:ms-3 pointer-coarse:size-10"
          aria-label="Sign out"
          title="Sign out"
          onClick={signOut}
        >
          <LogOutIcon />
        </Button>
      </div>
    </div>
  );
}
