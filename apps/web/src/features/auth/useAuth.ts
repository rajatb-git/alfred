import type { AuthStatus } from "@alfred/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useDrafts } from "@/features/composer/drafts";
import { api, SESSION_ENDED_EVENT } from "@/lib/api";
import { queryKeys } from "@/lib/query";

export function useAuthStatus() {
  const client = useQueryClient();
  useEffect(() => {
    const ended = () =>
      client.setQueryData<AuthStatus>(queryKeys.auth, (old) =>
        old ? { ...old, authenticated: false } : old,
      );
    window.addEventListener(SESSION_ENDED_EVENT, ended);
    return () => window.removeEventListener(SESSION_ENDED_EVENT, ended);
  }, [client]);
  return useQuery({
    queryKey: queryKeys.auth,
    queryFn: () => api<AuthStatus>("/api/auth/status"),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export async function signOut(): Promise<void> {
  await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
  // Half-typed messages shouldn't outlast the session on a shared computer.
  useDrafts.persist.clearStorage();
  // Nor the trips and boarding passes kept for when there's no signal.
  if ("caches" in window) await caches.delete("alfred-trips").catch(() => undefined);
  window.location.assign("/");
}
