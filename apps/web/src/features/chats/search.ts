import type { ThreadSearchHit } from "@alfred/shared";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/query";

/**
 * The chats that mention `query` in their title or messages, as chat id to the line that
 * mentions it. Empty while there's nothing to look for.
 */
export function useChatSearch(query: string): Map<string, string> {
  const q = query.trim();
  const { data } = useQuery({
    queryKey: queryKeys.search(q),
    queryFn: () => api<ThreadSearchHit[]>(`/api/threads/search?q=${encodeURIComponent(q)}`),
    enabled: q.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  return useMemo(
    () => new Map(q && data ? data.map((hit) => [hit.threadId, hit.snippet]) : []),
    [q, data],
  );
}
