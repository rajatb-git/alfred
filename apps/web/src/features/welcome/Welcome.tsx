import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { LampOrb } from "@/components/alfred/LampOrb";
import { useModels } from "@/features/models/useModels";
import { openSettings } from "@/features/settings/route";
import { useGoogleAccounts } from "@/features/tools/google/parts";
import { greeting } from "@/lib/greeting";
import { firstName } from "./suggestions";

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

const dateLine = (date: Date) =>
  new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" }).format(
    date,
  );

/** The greeting, which follows the clock past the hour an idle tab was opened. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** A new chat opens on the lamp, a greeting and the date; it says so when Ollama isn't answering. */
export function Welcome() {
  const now = useNow();
  const { data: accounts = [], isSuccess: accountsKnown } = useGoogleAccounts();
  const { data: models } = useModels();
  const owner = accounts.find((a) => a.isDefault) ?? accounts[0];
  const name = firstName(owner?.name);
  const unreachable = models?.reachable === false;
  const noModels = models?.reachable && models.models.length === 0;

  return (
    <div className="mb-7 flex items-center gap-4 px-1">
      <motion.div
        initial={{ opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.7, ease: EASE_OUT }}
        className="shrink-0"
      >
        <LampOrb size={52} />
      </motion.div>
      <div className="min-w-0">
        <motion.h1
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, delay: 0.12, ease: EASE_OUT }}
          className="font-display text-foreground text-4xl leading-tight font-medium tracking-tight sm:text-[2.75rem]"
        >
          {greeting(now)}
          {name ? `, ${name}` : ""}
        </motion.h1>
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.3 }}
          className="text-muted-foreground mt-0.5 text-sm"
          role={unreachable || noModels ? "status" : undefined}
        >
          {unreachable ? (
            <span className="text-rose inline-flex items-center gap-2">
              <span aria-hidden className="bg-rose size-1.5 rounded-full" />
              Ollama isn't answering, so Alfred can't reply yet.
            </span>
          ) : noModels ? (
            "Ollama has no models yet. Pull one, then choose it below."
          ) : (
            dateLine(now)
          )}
        </motion.p>
        {accountsKnown && accounts.length === 0 && !unreachable && (
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5, delay: 0.45 }}
            className="text-muted-foreground mt-1 text-sm"
          >
            <button
              type="button"
              onClick={() => openSettings("accounts")}
              className="text-foreground decoration-brass/60 hover:decoration-brass focus-visible:ring-ring/50 rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2"
            >
              Connect Google
            </button>{" "}
            so Alfred can read your mail, calendar and tasks.
          </motion.p>
        )}
      </div>
    </div>
  );
}
