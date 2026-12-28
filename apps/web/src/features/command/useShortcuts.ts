import { useAui } from "@assistant-ui/react";
import { useEffect } from "react";
import { stopReply } from "@/features/chats/running";
import { openSettings } from "@/features/settings/route";
import { showChat } from "@/features/trips/route";
import { queryClient, queryKeys } from "@/lib/query";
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
          showChat();
          void aui.threads.switchToNewThread();
          window.setTimeout(focusComposer, 50);
          break;
        case "focus":
          ui.setPaletteOpen(false);
          showChat();
          window.setTimeout(focusComposer, 50);
          break;
        case "sidebar":
          ui.toggleSidebar();
          break;
        case "stop": {
          if (aui.thread.getState().isRunning) aui.thread.cancelRun();
          // After a reload the server writes the reply without this page; ask it to stop.
          const chatId = aui.threadListItem.getState().remoteId;
          const running = queryClient.getQueryData<string[]>(queryKeys.running) ?? [];
          if (chatId && running.includes(chatId)) {
            void stopReply(chatId).then(() =>
              queryClient.invalidateQueries({ queryKey: queryKeys.running }),
            );
          }
          break;
        }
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
