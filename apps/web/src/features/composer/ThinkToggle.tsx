import { LightbulbIcon } from "lucide-react";
import { Toggle } from "@/components/ui/toggle";
import { useCurrentModel } from "@/features/models/useModels";
import { cn } from "@/lib/utils";
import { useChatSettings } from "@/stores/chat-settings";

/** Lets a model that can reason first do so; hidden for models that can't. */
export function ThinkToggle() {
  const model = useCurrentModel();
  const think = useChatSettings((s) => s.think);
  const setThink = useChatSettings((s) => s.setThink);
  if (!model?.capabilities.thinking) return null;
  return (
    <Toggle
      size="sm"
      pressed={think}
      onPressedChange={setThink}
      aria-label="Think before answering"
      title={think ? "Alfred thinks before answering" : "Answer straight away"}
      className={cn(
        "text-muted-foreground hover:text-foreground h-7 pointer-coarse:h-9 min-w-0 shrink-0 gap-1.5 rounded-full px-2.5 text-[13px] font-normal",
        "data-[state=on]:bg-brass/15 data-[state=on]:text-brass",
      )}
    >
      <LightbulbIcon aria-hidden className="size-3.5" />
      <span className="hidden sm:inline">Think</span>
    </Toggle>
  );
}
