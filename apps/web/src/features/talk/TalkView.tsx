import { useAui } from "@assistant-ui/react";
import { AudioLinesIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useRef } from "react";
import { AlfredMark } from "@/components/alfred/AlfredMark";
import { Button } from "@/components/ui/button";
import { focusComposerEnd } from "@/features/composer/ComposerPopovers";
import { useBackCloses } from "@/hooks/use-back-closes";
import { cn } from "@/lib/utils";
import { useUi } from "@/stores/ui";
import { type TalkPhase, useTalk } from "./use-talk";

const STATUS: Record<TalkPhase, string> = {
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Tap to interrupt",
  paused: "Tap to talk",
};

/** In the message box while it's empty, where the browser can listen and speak. */
export function TalkButton() {
  const setTalking = useUi((s) => s.setTalking);
  return (
    <Button
      size="icon"
      className="size-7 rounded-full pointer-coarse:size-9"
      aria-label="Talk hands-free"
      title="Talk hands-free"
      onClick={() => setTalking(true)}
    >
      <AudioLinesIcon />
    </Button>
  );
}

/** A conversation out loud, over the chat it's in. */
export function TalkView() {
  const aui = useAui();
  const setTalking = useUi((s) => s.setTalking);
  const close = useCallback(() => {
    setTalking(false);
    focusComposerEnd();
  }, [setTalking]);
  useBackCloses(true, close);
  const { phase, heard, saying, problem, listen, pause } = useTalk(close);
  const view = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    mark.current?.focus();
    // The message box behind this takes the focus whenever a reply starts.
    const keepFocus = ({ target }: FocusEvent) => {
      if (!view.current?.contains(target as Node)) mark.current?.focus();
    };
    const onKeyDown = ({ key }: KeyboardEvent) => key === "Escape" && close();
    document.addEventListener("focusin", keepFocus);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("focusin", keepFocus);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [close]);

  return (
    <div
      ref={view}
      role="dialog"
      aria-modal="true"
      aria-label="Talking with Alfred"
      className="bg-background page-in fixed inset-0 z-50 flex flex-col items-center justify-center gap-10 px-6 text-center"
    >
      <Button
        variant="ghost"
        size="icon"
        className="absolute top-3 right-3 size-11"
        aria-label="Stop talking"
        onClick={close}
      >
        <XIcon className="size-5" />
      </Button>
      <button
        ref={mark}
        type="button"
        aria-label={phase === "listening" ? "Pause" : "Talk"}
        // Not disabled, as it would lose the focus.
        aria-disabled={phase === "thinking"}
        onClick={phase === "thinking" ? undefined : phase === "listening" ? pause : listen}
        className={cn(
          "focus-visible:ring-ring relative rounded-[22%] outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-offset-8 focus-visible:ring-offset-transparent",
          phase === "listening" && "talk-rings",
          phase === "speaking" && "talk-words",
          phase === "paused" && "opacity-60",
        )}
      >
        <AlfredMark size={148} isWorking={phase === "thinking"} />
      </button>
      <div className="min-h-32 max-w-xl">
        <p role="status" className="text-muted-foreground text-sm">
          {STATUS[phase]}
        </p>
        <p className="font-display text-foreground mt-3 text-2xl leading-snug sm:text-3xl">
          {/* What he asked stays until they speak. */}
          {phase === "listening" ? heard || saying : phase === "thinking" ? heard : saying}
        </p>
        {problem && <p className="text-rose mt-3 text-sm">{problem}</p>}
      </div>
      {phase === "thinking" && (
        <Button variant="outline" onClick={() => aui.thread().cancelRun()}>
          Never mind
        </Button>
      )}
    </div>
  );
}
