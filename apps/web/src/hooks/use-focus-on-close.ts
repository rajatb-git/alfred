import { useCallback, useEffect, useRef } from "react";

/**
 * A ref for the control that opened a form. When the form closes (open goes from true to
 * false), that control gets focus back, so keyboard and screen reader users stay in place.
 * It also works when the control only mounts after the form's exit animation.
 */
export function useFocusOnClose<T extends HTMLElement>(open: boolean) {
  const wasOpen = useRef(open);
  const owed = useRef(false);
  const node = useRef<T | null>(null);

  useEffect(() => {
    if (wasOpen.current && !open) owed.current = true;
    wasOpen.current = open;
    if (owed.current && node.current) {
      node.current.focus();
      owed.current = false;
    }
  }, [open]);

  return useCallback((element: T | null) => {
    node.current = element;
    if (element && owed.current) {
      element.focus();
      owed.current = false;
    }
  }, []);
}
