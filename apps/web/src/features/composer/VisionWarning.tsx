import { useAuiState } from "@assistant-ui/react";
import { EyeOffIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCurrentModel, useModels } from "@/features/models/useModels";
import { useChatSettings } from "@/stores/chat-settings";

/** Says so when images are attached but the chosen model can't see them, and offers one that can. */
export function VisionWarning() {
  const model = useCurrentModel();
  const { data } = useModels();
  const setModelId = useChatSettings((s) => s.setModelId);
  const hasImage = useAuiState((s) => s.composer.attachments.some((a) => a.type === "image"));
  const show = Boolean(model && hasImage && !model.capabilities.vision);
  const seeing = data?.models.find((m) => m.capabilities.vision);
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          className="flex flex-wrap items-center gap-x-2 gap-y-1 overflow-hidden px-3 pb-1 text-sm text-muted-foreground"
          role="status"
        >
          <EyeOffIcon className="size-4 shrink-0 text-brass" />
          <span>
            {model?.name} can't see images.{" "}
            {seeing ? "" : "Add a model with vision to have Alfred look at them."}
          </span>
          {seeing && (
            <button
              type="button"
              className="text-foreground decoration-brass/60 hover:decoration-brass rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              onClick={() => setModelId(seeing.id === data?.defaultModelId ? null : seeing.id)}
            >
              Use {seeing.name}
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
