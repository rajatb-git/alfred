import { create } from "zustand";
import { persist } from "zustand/middleware";

type DebugState = {
  /** Debug mode shows the container's live use in a small panel on every page. */
  on: boolean;
  /** The panel folded down to one line, so it covers less. */
  folded: boolean;
  setOn: (on: boolean) => void;
  setFolded: (folded: boolean) => void;
};

export const useDebug = create<DebugState>()(
  persist(
    (set) => ({
      on: false,
      folded: false,
      setOn: (on) => set({ on }),
      setFolded: (folded) => set({ folded }),
    }),
    { name: "alfred.debug" },
  ),
);
