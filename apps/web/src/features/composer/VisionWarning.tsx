import { useAuiState } from "@assistant-ui/react";
import { EyeOffIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCurrentModel } from "@/features/models/useModels";

/** Says so when images are attached but the chosen model can't see them. */
export function VisionWarning() {
  const model = useCurrentModel();
  const hasImage = useAuiState((s) => s.composer.attachments.some((a) => a.type === "image"));
  const show = Boolean(model && hasImage && !model.capabilities.vision);
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.p
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          className="flex items-center gap-2 overflow-hidden px-3 pb-1 text-sm text-muted-foreground"
          role="status"
        >
          <EyeOffIcon className="size-4 shrink-0 text-brass" />
          {model?.name} can't see images. Pick a model with vision to have Alfred look at them.
        </motion.p>
      )}
    </AnimatePresence>
  );
}
