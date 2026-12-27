import { useEffect } from "react";
import { flushSync } from "react-dom";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type Theme = "dark" | "light" | "system";

type AppearanceState = {
  theme: Theme;
  reduceMotion: boolean;
  setTheme: (theme: Theme) => void;
  setReduceMotion: (value: boolean) => void;
};

export const useAppearanceStore = create<AppearanceState>()(
  persist(
    (set) => ({
      theme: "dark",
      reduceMotion: false,
      setTheme: (theme) => set({ theme }),
      setReduceMotion: (reduceMotion) => set({ reduceMotion }),
    }),
    { name: "alfred.appearance" },
  ),
);

const systemDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

function resolveTheme(theme: Theme): "dark" | "light" {
  if (theme === "system") return systemDark() ? "dark" : "light";
  return theme;
}

/** The theme actually shown, after resolving "system". */
export function useAppearance(): { resolved: "dark" | "light"; theme: Theme } {
  const theme = useAppearanceStore((s) => s.theme);
  return { theme, resolved: resolveTheme(theme) };
}

const wantsLessMotion = () =>
  useAppearanceStore.getState().reduceMotion ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Changes the theme, which spreads over the page from `from` where the browser can do that. */
export function switchTheme(theme: Theme, from?: Element | null): void {
  const change = () => useAppearanceStore.getState().setTheme(theme);
  const isSame = resolveTheme(theme) === resolveTheme(useAppearanceStore.getState().theme);
  if (isSame || !document.startViewTransition || wantsLessMotion()) {
    change();
    return;
  }
  const box = from?.getBoundingClientRect();
  const root = document.documentElement;
  root.style.setProperty("--theme-x", box ? `${box.x + box.width / 2}px` : "50%");
  root.style.setProperty("--theme-y", box ? `${box.y + box.height / 2}px` : "50%");
  // The page is pictured right after this, so the new colours have to be there by then.
  root.classList.add("changing-theme");
  const spread = document.startViewTransition(() => flushSync(change));
  void spread.finished.finally(() => root.classList.remove("changing-theme"));
}

/** Keeps the <html> classes in step with the stored appearance. */
export function useApplyAppearance(): void {
  const theme = useAppearanceStore((s) => s.theme);
  const reduceMotion = useAppearanceStore((s) => s.reduceMotion);
  useEffect(() => {
    const apply = () => {
      const resolved = resolveTheme(theme);
      const root = document.documentElement;
      root.classList.toggle("dark", resolved === "dark");
      root.style.colorScheme = resolved;
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", resolved === "dark" ? "#132A30" : "#EEF2F1");
    };
    apply();
    if (theme !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);
  useEffect(() => {
    document.documentElement.classList.toggle("reduce-motion", reduceMotion);
  }, [reduceMotion]);
}
