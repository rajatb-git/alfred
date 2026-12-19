import type { ModelInfo, ModelsResponse } from "@alfred/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, jsonBody } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { useChatSettings } from "@/stores/chat-settings";
import { modelLabel } from "./format";

export function useModels() {
  return useQuery({
    queryKey: queryKeys.models,
    queryFn: () => api<ModelsResponse>("/api/models"),
    staleTime: 30_000,
    refetchInterval: (query) => (query.state.data?.reachable === false ? 15_000 : false),
  });
}

/** The model the next message goes to: the one picked in the composer, else the server default. */
export function useCurrentModel(): ModelInfo | undefined {
  const { data } = useModels();
  const picked = useChatSettings((s) => s.modelId);
  if (!data) return undefined;
  const id = picked && data.models.some((m) => m.id === picked) ? picked : data.defaultModelId;
  return data.models.find((m) => m.id === id);
}

/** Makes a model the one new chats use, and drops any one-off pick in the composer. */
export function useMakeDefaultModel() {
  const client = useQueryClient();
  const setModelId = useChatSettings((s) => s.setModelId);
  return async (model: ModelInfo) => {
    try {
      await api("/api/settings/default-model", jsonBody({ modelId: model.id }, "PUT"));
      setModelId(null);
      await client.invalidateQueries({ queryKey: queryKeys.models });
      toast.success(`New chats use ${modelLabel(model)}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't change the default model.");
    }
  };
}

/** Asks the server to look at Ollama again rather than answer from its cache. */
export function useCheckOllamaAgain() {
  const { refetch } = useModels();
  return async () => {
    await api("/api/models?fresh=1").catch(() => undefined);
    await refetch();
  };
}
