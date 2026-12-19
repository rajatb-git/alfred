import type { ModelInfo } from "@alfred/shared";
import { RotateCwIcon } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { CAPABILITIES, CapabilityMarks } from "@/features/composer/ModelPicker";
import { modelFacts, modelLabel } from "@/features/models/format";
import { useCheckOllamaAgain, useMakeDefaultModel, useModels } from "@/features/models/useModels";
import { cn } from "@/lib/utils";
import { CopyField } from "./CopyField";
import { PageHeading, Section } from "./parts";

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** 4_700_000_000 bytes reads as "4.7 GB on disk". */
export function diskSize(bytes: number | undefined): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB on disk`;
  return `${Math.max(1, Math.round(bytes / 1e6))} MB on disk`;
}

function ModelRow({
  model,
  isDefault,
  index,
}: {
  model: ModelInfo;
  isDefault: boolean;
  index: number;
}) {
  const makeDefault = useMakeDefaultModel();
  const [saving, setSaving] = useState(false);
  const facts = [modelFacts(model), model.quantization, diskSize(model.sizeBytes)]
    .filter(Boolean)
    .join(", ");
  return (
    <motion.li
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay: Math.min(index, 8) * 0.04, ease: EASE_OUT }}
      className="border-border/70 flex items-center gap-3 border-b py-3.5 last:border-b-0"
    >
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-foreground truncate font-medium">{modelLabel(model)}</span>
          <CapabilityMarks model={model} />
          {isDefault && (
            <span className="text-brass bg-brass/10 rounded-full px-2 text-xs leading-5">
              New chats use this
            </span>
          )}
        </p>
        {facts && <p className="text-muted-foreground mt-0.5 truncate text-sm">{facts}</p>}
      </div>
      {!isDefault && (
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground hover:text-foreground shrink-0"
          disabled={saving}
          aria-label={`Use ${modelLabel(model)} for new chats`}
          onClick={async () => {
            setSaving(true);
            await makeDefault(model);
            setSaving(false);
          }}
        >
          Use for new chats
        </Button>
      )}
    </motion.li>
  );
}

export function ModelsSettings() {
  const { data, isPending, isFetching } = useModels();
  const checkAgain = useCheckOllamaAgain();
  const models = data?.models ?? [];
  const reachable = data?.reachable !== false;

  return (
    <div>
      <PageHeading title="Models">
        Alfred thinks with these models, which Ollama runs on your own hardware. Pick one for a
        single chat from the message box; the one marked here is where every new chat starts.
      </PageHeading>

      <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <span
          aria-hidden
          className={cn(
            "size-2 shrink-0 rounded-full",
            isPending ? "bg-muted-foreground/50" : reachable ? "bg-verdigris" : "bg-rose",
          )}
        />
        <span className={cn("min-w-0", reachable ? "text-foreground/90" : "text-rose")}>
          {isPending
            ? "Asking Ollama…"
            : reachable
              ? `Ollama is answering at ${data?.ollamaUrl}`
              : `Alfred can't reach Ollama at ${data?.ollamaUrl}`}
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground hover:text-foreground h-7"
          disabled={isFetching}
          onClick={() => void checkAgain()}
        >
          <RotateCwIcon className={cn(isFetching && "animate-spin motion-reduce:animate-none")} />
          Check again
        </Button>
      </div>
      {!reachable && data?.error && (
        <p className="text-muted-foreground mt-2 max-w-prose text-sm leading-relaxed">
          The last try ended with “{data.error}”. Check that Ollama is running, and that OLLAMA_URL
          in Alfred's settings file points at it.
        </p>
      )}

      <Section title={models.length ? "Installed" : "No models yet"}>
        {isPending ? (
          <div className="bg-muted/40 mt-3 h-16 animate-pulse rounded-xl motion-reduce:animate-none" />
        ) : models.length ? (
          <>
            <ul className="mt-1">
              {models.map((model, i) => (
                <ModelRow
                  key={model.id}
                  model={model}
                  index={i}
                  isDefault={model.id === data?.defaultModelId}
                />
              ))}
            </ul>
            <ul className="text-muted-foreground mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
              {CAPABILITIES.map(({ key, Icon, label }) => (
                <li key={key} className="flex items-center gap-1.5">
                  <Icon aria-hidden className="size-3.5" />
                  {label}
                </li>
              ))}
            </ul>
          </>
        ) : (
          reachable && (
            <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
              Ollama is running but has no models. Add one below.
            </p>
          )
        )}
      </Section>

      <Section title="Add a model">
        <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
          Run this on the machine where Ollama is installed, then press Check again. A model that
          sees images lets Alfred read photos and scans; one that uses tools lets it search, read
          mail and run your home.
        </p>
        <CopyField label="Pull command" value="ollama pull qwen2.5vl:7b" />
      </Section>
    </div>
  );
}
