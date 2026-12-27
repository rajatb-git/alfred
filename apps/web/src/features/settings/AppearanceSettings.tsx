import { motion } from "motion/react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { switchTheme, type Theme, useAppearanceStore } from "@/stores/appearance";
import { PageHeading, Section } from "./parts";

const LIGHT = { bg: "#eef2f1", ink: "#15313a", accent: "#94712f" };
const DARK = { bg: "#132a30", ink: "#ede6d6", accent: "#c9a45c" };

const THEMES: { id: Theme; name: string; note: string }[] = [
  { id: "system", name: "Match this device", note: "Light by day, dark by night, if it changes" },
  { id: "light", name: "Light", note: "Pale sage with brass" },
  { id: "dark", name: "Dark", note: "Deep petrol with brass" },
];

/** A small drawing of the chat in one theme: a sidebar, two lines of text and the send button. */
function Swatch({ palette }: { palette: typeof LIGHT }) {
  return (
    <svg viewBox="0 0 80 48" aria-hidden className="block h-full w-full">
      <rect width="80" height="48" fill={palette.bg} />
      <rect width="20" height="48" fill={palette.ink} opacity="0.07" />
      <rect x="27" y="12" width="34" height="3" rx="1.5" fill={palette.ink} opacity="0.75" />
      <rect x="27" y="19" width="24" height="3" rx="1.5" fill={palette.ink} opacity="0.4" />
      <rect x="27" y="32" width="46" height="9" rx="4.5" fill={palette.ink} opacity="0.08" />
      <circle cx="68.5" cy="36.5" r="2.6" fill={palette.accent} />
    </svg>
  );
}

function ThemePreview({ id }: { id: Theme }) {
  if (id !== "system") return <Swatch palette={id === "dark" ? DARK : LIGHT} />;
  return (
    <div className="relative h-full w-full">
      <Swatch palette={LIGHT} />
      <div className="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]">
        <Swatch palette={DARK} />
      </div>
    </div>
  );
}

export function AppearanceSettings() {
  const theme = useAppearanceStore((s) => s.theme);
  const reduceMotion = useAppearanceStore((s) => s.reduceMotion);
  const setReduceMotion = useAppearanceStore((s) => s.setReduceMotion);

  return (
    <div>
      <PageHeading title="Appearance">
        How Alfred looks in this browser. Each browser keeps its own choice.
      </PageHeading>

      <Section title="Theme">
        <div
          role="radiogroup"
          aria-label="Theme"
          className="mt-3 grid grid-cols-3 gap-2 sm:gap-3"
          onKeyDown={(e) => {
            // Arrow keys move the choice, as with any group of radio buttons.
            const keys: Record<string, number> = {
              ArrowRight: 1,
              ArrowDown: 1,
              ArrowLeft: -1,
              ArrowUp: -1,
            };
            const step = keys[e.key];
            if (!step) return;
            e.preventDefault();
            const at = THEMES.findIndex((option) => option.id === theme);
            const next = THEMES[(at + step + THEMES.length) % THEMES.length]!;
            const card = e.currentTarget.querySelector<HTMLElement>(`[data-theme="${next.id}"]`);
            switchTheme(next.id, card);
            card?.focus();
          }}
        >
          {THEMES.map((option) => {
            const chosen = theme === option.id;
            return (
              // biome-ignore lint/a11y/useSemanticElements: a card with a drawing, not a bare radio.
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={chosen}
                tabIndex={chosen ? 0 : -1}
                data-theme={option.id}
                onClick={(e) => switchTheme(option.id, e.currentTarget)}
                className={cn(
                  "group/theme focus-visible:ring-ring relative rounded-xl border p-2 text-start outline-none transition-colors focus-visible:ring-2",
                  chosen ? "border-brass/70" : "border-border hover:border-foreground/25",
                )}
              >
                <div className="aspect-[5/3] overflow-hidden rounded-lg">
                  <ThemePreview id={option.id} />
                </div>
                <p className="text-foreground mt-2 px-0.5 text-sm font-medium">{option.name}</p>
                <p className="text-muted-foreground px-0.5 pb-0.5 text-xs max-sm:sr-only">
                  {option.note}
                </p>
                {chosen && (
                  <motion.span
                    layoutId="theme-ring"
                    aria-hidden
                    className="ring-brass/60 pointer-events-none absolute inset-0 rounded-xl ring-1"
                    transition={{ type: "spring", stiffness: 500, damping: 40 }}
                  />
                )}
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Motion">
        <div className="mt-3 flex items-start justify-between gap-6">
          <div>
            <Label htmlFor="calm-motion" className="text-foreground text-sm font-normal">
              Calm the animations
            </Label>
            <p className="text-muted-foreground mt-0.5 max-w-prose text-xs leading-relaxed">
              Turns off slides, springs and the moving light. Alfred already does this when your
              device asks for less motion.
            </p>
          </div>
          <Switch id="calm-motion" checked={reduceMotion} onCheckedChange={setReduceMotion} />
        </div>
      </Section>
    </div>
  );
}
