import { useAui } from "@assistant-ui/react";
import { useEffect } from "react";
import { openSettings } from "@/features/settings/route";
import { focusComposer, useUi } from "@/stores/ui";
import { matchShortcut } from "./shortcuts";

/** The app-wide keyboard shortcuts; see SHORTCUTS for the list. */
export function useShortcuts(): void {
  const aui = useAui();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const id = matchShortcut(event);
      if (!id) return;
      event.preventDefault();
      const ui = useUi.getState();
      switch (id) {
        case "palette":
          ui.setPaletteOpen(!ui.paletteOpen);
          break;
        case "new-chat":
          ui.setPaletteOpen(false);
          void aui.threads.switchToNewThread();
          window.setTimeout(focusComposer, 50);
          break;
        case "focus":
          ui.setPaletteOpen(false);
          focusComposer();
          break;
        case "sidebar":
          ui.toggleSidebar();
          break;
        case "stop":
          if (aui.thread.getState().isRunning) aui.thread.cancelRun();
          break;
        case "settings":
          ui.setPaletteOpen(false);
          openSettings();
          break;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [aui]);
}
