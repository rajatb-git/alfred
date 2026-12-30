import type {
  BillsState,
  HabitsState,
  HomeAssistantRecord,
  HomeAssistantStatus,
  McpServerRecord,
  McpServerStatus,
  PackagesState,
  ProxmoxCheck,
  ProxmoxRecord,
  RepliesState,
  ReturnsState,
  ShowsState,
  SpendingState,
  TaxState,
} from "@alfred/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { queryClient, queryKeys } from "@/lib/query";
import { browserTimezone } from "@/stores/chat-settings";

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

/** Whether package tracking is on, and what's on its way. */
export function usePackages() {
  return useQuery({
    queryKey: queryKeys.packages,
    queryFn: () => api<PackagesState>("/api/packages"),
    staleTime: 60_000,
  });
}

/** Whether billing emails are read, and what's due. */
export function useBills() {
  return useQuery({
    queryKey: queryKeys.bills,
    queryFn: () => api<BillsState>("/api/bills"),
    staleTime: 60_000,
  });
}

/** The owner's time zone, which says when a day and a month start. */
export const spendingQuery = () => `?${new URLSearchParams({ timezone: browserTimezone() })}`;

/** The banks that are connected, and this month's spending. */
export function useSpending() {
  return useQuery({
    queryKey: queryKeys.spending,
    queryFn: () => api<SpendingState>(`/api/spending${spendingQuery()}`),
    staleTime: 60_000,
    // While a sign-in is under way, or a new bank's history comes in, there's news every few seconds.
    refetchInterval: ({ state: { data } }) =>
      data?.isLinking || data?.banks.some((bank) => bank.isFilling && !bank.error) ? 3000 : false,
  });
}

/** What can still go back to a shop. */
export function useReturns() {
  return useQuery({
    queryKey: queryKeys.returns,
    queryFn: () => api<ReturnsState>("/api/returns"),
    staleTime: 60_000,
  });
}

/** This season's tax forms. */
export function useTax() {
  return useQuery({
    queryKey: queryKeys.tax,
    queryFn: () => api<TaxState>("/api/tax"),
    staleTime: 60_000,
  });
}

/** Emails that nobody has answered. */
export function useReplies() {
  return useQuery({
    queryKey: queryKeys.replies,
    queryFn: () => api<RepliesState>("/api/replies"),
    staleTime: 60_000,
  });
}

/** The films and series the owner watches. Says where they are, for the right services and days. */
export function useShows() {
  const { region } = new Intl.Locale(navigator.language);
  return useQuery({
    queryKey: queryKeys.shows,
    queryFn: () =>
      api<ShowsState>(
        `/api/shows?${new URLSearchParams({ timezone: browserTimezone(), ...(region && { region }) })}`,
      ),
    staleTime: 60_000,
  });
}

/** What the owner does at home most days, and what of it is automated. */
export function useHabits() {
  return useQuery({
    queryKey: queryKeys.habits,
    queryFn: () => api<HabitsState>("/api/habits"),
    staleTime: 60_000,
  });
}
