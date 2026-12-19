import type { ModelInfo, ModelsResponse } from "@alfred/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query";
import { useChatSettings } from "@/stores/chat-settings";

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
