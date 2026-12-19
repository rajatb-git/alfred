import type { ModelInfo } from "@alfred/shared";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckIcon,
  ChevronDownIcon,
  EyeIcon,
  LightbulbIcon,
  RotateCwIcon,
  WrenchIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { modelFacts, modelLabel } from "@/features/models/format";
import { useCurrentModel, useModels } from "@/features/models/useModels";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { cn } from "@/lib/utils";
import { useChatSettings } from "@/stores/chat-settings";

const CAPABILITIES = [
  { key: "vision", Icon: EyeIcon, label: "Sees images" },
  { key: "tools", Icon: WrenchIcon, label: "Uses tools" },
  { key: "thinking", Icon: LightbulbIcon, label: "Thinks before answering" },
] as const;

export function CapabilityMarks({ model, className }: { model: ModelInfo; className?: string }) {
  const marks = CAPABILITIES.filter((c) => model.capabilities[c.key]);
  if (!marks.length) return null;
  return (
    <span className={cn("flex items-center gap-1.5", className)}>
      {marks.map(({ key, Icon, label }) => (
        <span key={key} title={label} className="text-muted-foreground inline-flex">
          <Icon aria-hidden className="size-3.5" />
          <span className="sr-only">{label}</span>
        </span>
      ))}
    </span>
  );
}

/** The composer's model choice: which Ollama model the next message goes to. */
export function ModelPicker() {
  const [open, setOpen] = useState(false);
  const { data, isPending, refetch, isFetching } = useModels();
  const current = useCurrentModel();
  const setModelId = useChatSettings((s) => s.setModelId);
  const client = useQueryClient();

  const unreachable = data?.reachable === false;
  const label = isPending
    ? "Models"
    : unreachable
      ? "Ollama isn't answering"
      : current
        ? modelLabel(current)
        : "Choose a model";

  const choose = (model: ModelInfo) => {
    setModelId(model.id === data?.defaultModelId ? null : model.id);
    setOpen(false);
  };

  const makeDefault = async (model: ModelInfo) => {
    try {
      await api("/api/settings/default-model", jsonBody({ modelId: model.id }, "PUT"));
      setModelId(null);
      await client.invalidateQueries({ queryKey: queryKeys.models });
      toast.success(`New chats use ${modelLabel(model)}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't change the default model.");
    }
  };

  const retry = async () => {
    // Ask the server to look again rather than answer from its cache.
    await api("/api/models?fresh=1").catch(() => undefined);
    void refetch();
  };

  const models = data?.models ?? [];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Model: ${label}. Choose a model`}
          className={cn(
            "text-muted-foreground hover:text-foreground h-7 max-w-[11rem] gap-1.5 rounded-full px-2.5 text-[13px] font-normal",
            unreachable && "text-rose hover:text-rose",
          )}
        >
          {unreachable && <span aria-hidden className="bg-rose size-1.5 shrink-0 rounded-full" />}
          <span className="truncate">{label}</span>
          <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" sideOffset={10} className="w-80 p-0">
        {unreachable ? (
          <div className="space-y-3 p-4 text-sm">
            <p className="text-foreground font-medium">Alfred can't reach Ollama</p>
            <p className="text-muted-foreground">
              It looked at{" "}
              <span className="text-foreground font-mono text-xs">{data?.ollamaUrl}</span>
              {data?.error ? ` and got: ${data.error}` : "."} Check that Ollama is running and that
              OLLAMA_URL points at it.
            </p>
            <Button size="sm" variant="secondary" onClick={retry} disabled={isFetching}>
              <RotateCwIcon className={cn(isFetching && "animate-spin")} />
              Try again
            </Button>
          </div>
        ) : models.length === 0 ? (
          <div className="space-y-2 p-4 text-sm">
            <p className="text-foreground font-medium">Ollama has no models yet</p>
            <p className="text-muted-foreground">
              Pull one on the Ollama machine, then try again. A small model that sees images and
              uses tools is a good start:
            </p>
            <code className="bg-muted block rounded-md px-2 py-1.5 font-mono text-xs">
              ollama pull qwen2.5vl:7b
            </code>
            <Button size="sm" variant="secondary" onClick={retry} disabled={isFetching}>
              <RotateCwIcon className={cn(isFetching && "animate-spin")} />
              Try again
            </Button>
          </div>
        ) : (
          <Command loop>
            {models.length > 6 && <CommandInput placeholder="Find a model" />}
            <CommandList className="max-h-80">
              <CommandEmpty>No model by that name.</CommandEmpty>
              <CommandGroup>
                {models.map((model) => {
                  const selected = model.id === current?.id;
                  const isDefault = model.id === data?.defaultModelId;
                  return (
                    <CommandItem
                      key={model.id}
                      value={`${model.name} ${model.family ?? ""}`}
                      onSelect={() => choose(model)}
                      className="group/model flex items-start gap-2.5 py-2"
                    >
                      <CheckIcon
                        aria-hidden
                        className={cn(
                          "text-brass mt-0.5 size-4 shrink-0",
                          selected ? "opacity-100" : "opacity-0",
                        )}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate font-medium">{modelLabel(model)}</span>
                          {isDefault && (
                            <span className="text-brass shrink-0 text-xs">Default</span>
                          )}
                        </span>
                        <span className="text-muted-foreground flex items-center gap-2 text-xs">
                          <span className="truncate">{modelFacts(model)}</span>
                          <CapabilityMarks model={model} className="ml-auto" />
                        </span>
                      </span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
            {current && current.id !== data?.defaultModelId && (
              <div className="border-t p-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground w-full justify-start font-normal"
                  onClick={() => makeDefault(current)}
                >
                  Use {modelLabel(current)} for new chats
                </Button>
              </div>
            )}
          </Command>
        )}
      </PopoverContent>
    </Popover>
  );
}
