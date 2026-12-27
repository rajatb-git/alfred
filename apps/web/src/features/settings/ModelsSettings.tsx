import type { ModelInfo, ModelSpeed } from "@alfred/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RotateCwIcon } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CAPABILITIES, CapabilityMarks } from "@/features/composer/ModelPicker";
import { modelFacts, modelLabel } from "@/features/models/format";
import { useCheckOllamaAgain, useMakeDefaultModel, useModels } from "@/features/models/useModels";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { Checkup } from "./Checkup";
import { CopyField } from "./CopyField";
import { Field, FormButtons, More, PageHeading, Section } from "./parts";

const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** 4_700_000_000 bytes reads as "4.7 GB on disk". */
export function diskSize(bytes: number | undefined): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB on disk`;
  return `${Math.max(1, Math.round(bytes / 1e6))} MB on disk`;
}

/** "Writes about 38 tokens a second, first word after 2.1s, over 12 replies". */
export function speedLine(speed: ModelSpeed | undefined): string | null {
  if (!speed) return null;
  const wait = (speed.firstWordMs / 1000).toFixed(speed.firstWordMs < 10_000 ? 1 : 0);
  const over = speed.replies === 1 ? "from 1 reply" : `over ${speed.replies} replies`;
  return `Writes about ${speed.tokensPerSecond} tokens a second, first word after ${wait}s, ${over}`;
}

/** The model that writes fastest, once at least two have replied. */
export function quickestModel(speeds: Record<string, ModelSpeed> | undefined): string | null {
  const measured = Object.entries(speeds ?? {});
  if (measured.length < 2) return null;
  return measured.reduce((best, entry) =>
    entry[1].tokensPerSecond > best[1].tokensPerSecond ? entry : best,
  )[0];
}

function ModelRow({
  model,
  isDefault,
  index,
  speed,
  quickest,
}: {
  model: ModelInfo;
  isDefault: boolean;
  index: number;
  speed: ModelSpeed | undefined;
  quickest: boolean;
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
          {quickest && (
            <span className="text-verdigris bg-verdigris/10 rounded-full px-2 text-xs leading-5">
              Quickest
            </span>
          )}
        </p>
        {facts && <p className="text-muted-foreground mt-0.5 truncate text-sm">{facts}</p>}
        <p className="text-muted-foreground mt-0.5 text-sm">
          {speedLine(speed) ?? "No replies yet, so no speed to show"}
        </p>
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

/** Where Ollama is, for when it runs on another machine. Takes effect at once. */
function OllamaAddressForm({ current, onDone }: { current: string; onDone: () => void }) {
  const client = useQueryClient();
  const [url, setUrl] = useState(current);
  const save = useMutation({
    mutationFn: () =>
      api<{ ollamaUrl: string }>("/api/settings/ollama-url", jsonBody({ url }, "PUT")),
    onSuccess: ({ ollamaUrl }) => {
      toast.success(`Alfred now asks Ollama at ${ollamaUrl}`);
      void client.invalidateQueries({ queryKey: queryKeys.models });
      onDone();
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
      className="mt-3 max-w-md space-y-3"
    >
      <Field
        label="Ollama's address"
        hint="Such as http://192.168.1.20:11434. On another machine, Ollama has to listen on the network: start it there with OLLAMA_HOST=0.0.0.0."
      >
        {(id) => (
          <Input
            id={id}
            required
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            inputMode="url"
            spellCheck={false}
          />
        )}
      </Field>
      <FormButtons busy={save.isPending} label="Save" onCancel={onDone} />
    </form>
  );
}

const SIZES = [8192, 16384, 32768, 65536, 131072];

/** How much of a chat the model holds at once. Too small and Ollama drops the start of it. */
function ContextSize({ current }: { current: number }) {
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (numCtx: number) =>
      api<{ numCtx: number }>("/api/settings/context-size", jsonBody({ numCtx }, "PUT")),
    onSuccess: ({ numCtx }) => {
      toast.success(`Alfred now asks for ${numCtx.toLocaleString()} tokens of context`);
      void client.invalidateQueries({ queryKey: queryKeys.models });
    },
    onError: (error) => toast.error(error.message),
  });
  const sizes = SIZES.includes(current) ? SIZES : [...SIZES, current].sort((a, b) => a - b);
  return (
    <Section title="Context size">
      <p className="text-muted-foreground mt-1 max-w-prose text-sm leading-relaxed">
        How much of a chat the model holds at once.
      </p>
      <More>
        <p>
          That's Alfred's instructions, the tools it has loaded and the chat so far. When a chat
          doesn't fit, Ollama drops its start, your question included.
        </p>
        <p>
          Bigger needs more of the graphics card's memory; a model that can't go so far uses its own
          limit.
        </p>
      </More>
      <div className="mt-3">
        <Field label="Tokens of context">
          {(id) => (
            <select
              id={id}
              value={current}
              disabled={save.isPending}
              onChange={(e) => save.mutate(Number(e.target.value))}
              className="border-input bg-background/60 mt-1 h-9 w-full max-w-60 rounded-md border px-2 text-sm"
            >
              {sizes.map((size) => (
                <option key={size} value={size}>
                  {size.toLocaleString()}
                  {size === 32768 ? " (suggested)" : ""}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
    </Section>
  );
}

export function ModelsSettings() {
  const { data, isPending, isFetching } = useModels();
  const checkAgain = useCheckOllamaAgain();
  const models = data?.models ?? [];
  const reachable = data?.reachable !== false;
  const [changingAddress, setChangingAddress] = useState(false);

  return (
    <div>
      <PageHeading
        title="Models"
        more={
          <p>
            Ollama runs these models. Pick one for a single chat from the message box; the one
            marked here is where every new chat starts.
          </p>
        }
      >
        What Alfred thinks with, on your own hardware.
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
        {data && !changingAddress && (
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-foreground h-7"
            onClick={() => setChangingAddress(true)}
          >
            Change address
          </Button>
        )}
      </div>
      {!reachable && data?.error && !changingAddress && (
        <p className="text-muted-foreground mt-2 max-w-prose text-sm leading-relaxed">
          The last try ended with “{data.error}”. Check that Ollama is running there, or change the
          address if it runs on another machine.
        </p>
      )}
      {data && changingAddress && (
        <OllamaAddressForm current={data.ollamaUrl} onDone={() => setChangingAddress(false)} />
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
                  speed={data?.speeds?.[model.id]}
                  quickest={model.id === quickestModel(data?.speeds)}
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

      {data && <ContextSize current={data.numCtx} />}

      {data && models.length > 0 && (
        <Checkup models={models} defaultModelId={data.defaultModelId} />
      )}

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
