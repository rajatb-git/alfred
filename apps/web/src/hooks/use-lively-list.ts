import { useAutoAnimate } from "@formkit/auto-animate/react";
import { useEffect } from "react";
import { useAppearanceStore } from "@/stores/appearance";

/** A ref for a list whose rows slide as others come and go. */
export function useLivelyList() {
  const [ref, setOn] = useAutoAnimate<HTMLUListElement>({ duration: 260 });
  const reduceMotion = useAppearanceStore((s) => s.reduceMotion);
  useEffect(() => setOn(!reduceMotion), [setOn, reduceMotion]);
  return ref;
}
