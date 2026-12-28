import { create } from "zustand";
import { persist } from "zustand/middleware";

type UiState = {
  paletteOpen: boolean;
  /** Desktop only: the chat list folded away. Phones always use the sheet. */
  sidebarHidden: boolean;
  /** The owner is talking with Alfred hands-free. */
  isTalking: boolean;
  setPaletteOpen: (open: boolean) => void;
  setTalking: (isTalking: boolean) => void;
  toggleSidebar: () => void;
};

export const useUi = create<UiState>()(
  persist(
    (set) => ({
      paletteOpen: false,
      sidebarHidden: false,
      isTalking: false,
      setTalking: (isTalking) => set({ isTalking }),
      setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
      toggleSidebar: () => set((s) => ({ sidebarHidden: !s.sidebarHidden })),
    }),
    { name: "alfred.ui", partialize: (s) => ({ sidebarHidden: s.sidebarHidden }) },
  ),
);

/** Puts the caret in the message box, at the end of anything already typed. */
export function focusComposer(): void {
  const input = document.querySelector<HTMLTextAreaElement>("textarea.aui-composer-input");
  if (!input) return;
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}
