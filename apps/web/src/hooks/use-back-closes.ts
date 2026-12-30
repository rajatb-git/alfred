import { useEffect, useRef } from "react";

// Not in TypeScript's own types yet. Chrome on Android has it; a browser without it goes back a page.
declare const CloseWatcher: new () => EventTarget & { destroy(): void };

/** While something covers the page, the phone's back button closes it and stays on the page. */
export function useBackCloses(open: boolean, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open || !("CloseWatcher" in window)) return;
    const watcher = new CloseWatcher();
    watcher.addEventListener("close", () => latest.current());
    return () => watcher.destroy();
  }, [open]);
}
