import { useAui } from "@assistant-ui/react";
import { PaperclipIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

/** Lets files be dropped anywhere in the window, not only on the composer. */
export function WindowDropZone() {
  const aui = useAui();
  const [active, setActive] = useState(false);
  const depth = useRef(0);

  useEffect(() => {
    const onEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth.current++;
      setActive(true);
    };
    const onOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const onLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setActive(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth.current = 0;
      setActive(false);
      // The composer's own drop zone already handled a drop on it.
      if (event.defaultPrevented) return;
      event.preventDefault();
      const files = Array.from(event.dataTransfer?.files ?? []);
      for (const file of files) {
        aui.composer.addAttachment(file).catch((error: unknown) => {
          toast.error(`Couldn't attach ${file.name}`, {
            description: error instanceof Error ? error.message : undefined,
          });
        });
      }
    };
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [aui]);

  return (
    <AnimatePresence>
      {active && (
        <motion.div
          key="drop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-background/55 backdrop-blur-sm"
        >
          <motion.div
            initial={{ scale: 0.94, y: 8 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.96, y: 4 }}
            transition={{ type: "spring", stiffness: 380, damping: 26 }}
            className="shimmer-border glass-strong flex flex-col items-center gap-3 rounded-2xl px-14 py-10 text-center"
          >
            <PaperclipIcon className="size-7 text-brass" />
            <p className="font-display text-3xl">Drop to attach</p>
            <p className="text-sm text-muted-foreground">
              Images, PDFs, Word and Excel files, text and code
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
