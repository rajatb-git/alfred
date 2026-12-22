import type {
  HomeAssistantRecord,
  HomeAssistantStatus,
  McpServerRecord,
  McpServerStatus,
  PackagesState,
  PaperlessCheck,
  PaperlessRecord,
  ProxmoxCheck,
  ProxmoxRecord,
} from "@alfred/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { queryClient, queryKeys } from "@/lib/query";

export const serversKey = [...queryKeys.mcp, "servers"] as const;
export const statusKey = (id: string) => [...queryKeys.mcp, "status", id] as const;

export function useMcpServers() {
  return useQuery({
    queryKey: serversKey,
    queryFn: () => api<McpServerRecord[]>("/api/mcp/servers"),
    staleTime: 60_000,
  });
}

/** Connects to the server and lists its tools. Cached, since each check is a round trip. */
export function useMcpStatus(server: McpServerRecord) {
  return useQuery({
    queryKey: statusKey(server.id),
    queryFn: () => api<McpServerStatus>(`/api/mcp/servers/${server.id}/test`, { method: "POST" }),
    enabled: server.enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useMcpServer(id: string | undefined): McpServerRecord | undefined {
  const { data } = useMcpServers();
  return id ? data?.find((server) => server.id === id) : undefined;
}

/** `mcp:<id>` for every switched-on server, for the chat request. */
export function enabledMcpToolsets(): `mcp:${string}`[] {
  const servers = queryClient.getQueryData<McpServerRecord[]>(serversKey) ?? [];
  return servers.filter((server) => server.enabled).map((server) => `mcp:${server.id}` as const);
}

export const homeKey = queryKeys.home;
export const homeStatusKey = [...queryKeys.home, "status"] as const;

/** The connected Home Assistant, or null. */
export function useHomeAssistant() {
  return useQuery({
    queryKey: homeKey,
    queryFn: async () => (await api<{ home: HomeAssistantRecord | null }>("/api/home")).home,
    staleTime: 60_000,
  });
}

/** Checks Home Assistant answers. Cached, since each check is a round trip. */
export function useHomeStatus(connected: boolean) {
  return useQuery({
    queryKey: homeStatusKey,
    queryFn: () => api<HomeAssistantStatus>("/api/home/test", { method: "POST" }),
    enabled: connected,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export const proxmoxKey = queryKeys.proxmox;
export const proxmoxStatusKey = [...queryKeys.proxmox, "status"] as const;

/** The connected Proxmox server, or null. */
export function useProxmox() {
  return useQuery({
    queryKey: proxmoxKey,
    queryFn: async () => (await api<{ proxmox: ProxmoxRecord | null }>("/api/proxmox")).proxmox,
    staleTime: 60_000,
  });
}

/** Checks Proxmox answers. Cached, since each check is a round trip. */
export function useProxmoxStatus() {
  return useQuery({
    queryKey: proxmoxStatusKey,
    queryFn: () => api<ProxmoxCheck>("/api/proxmox/test", { method: "POST" }),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export const paperlessKey = queryKeys.paperless;
export const paperlessStatusKey = [...queryKeys.paperless, "status"] as const;

/** The connected Paperless, or null. */
export function usePaperless() {
  return useQuery({
    queryKey: paperlessKey,
    queryFn: async () =>
      (await api<{ paperless: PaperlessRecord | null }>("/api/paperless")).paperless,
    staleTime: 60_000,
  });
}

/** Checks Paperless answers. Cached, since each check is a round trip. */
export function usePaperlessStatus() {
  return useQuery({
    queryKey: paperlessStatusKey,
    queryFn: () => api<PaperlessCheck>("/api/paperless/test", { method: "POST" }),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Whether package tracking is on, and what's on its way. */
export function usePackages() {
  return useQuery({
    queryKey: queryKeys.packages,
    queryFn: () => api<PackagesState>("/api/packages"),
    staleTime: 60_000,
  });
}
