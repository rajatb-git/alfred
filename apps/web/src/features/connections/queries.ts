import type { McpServerRecord, McpServerStatus } from "@alfred/shared";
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
