import { create } from "zustand";
import { persist } from "zustand/middleware";

/** Debug mode shows the container's live use in a small panel on every page. */
export const useDebug = create<{ on: boolean; setOn: (on: boolean) => void }>()(
  persist((set) => ({ on: false, setOn: (on) => set({ on }) }), { name: "alfred.debug" }),
);
