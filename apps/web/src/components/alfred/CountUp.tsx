import { animate, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { useAppearanceStore } from "@/stores/appearance";

/** A number that runs up to its value, written by `format`. */
export function CountUp({ value, format }: { value: number; format: (value: number) => string }) {
  const isCalmed = useAppearanceStore((s) => s.reduceMotion);
  const isCalm = useReducedMotion() || isCalmed;
  const [shown, setShown] = useState(isCalm ? value : 0);
  useEffect(() => {
    if (isCalm) return setShown(value);
    const run = animate(0, value, { duration: 0.9, ease: [0.22, 1, 0.36, 1], onUpdate: setShown });
    return () => run.stop();
  }, [value, isCalm]);
  return format(shown);
}
