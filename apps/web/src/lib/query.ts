import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    },
  },
});

export const queryKeys = {
  auth: ["auth"] as const,
  info: ["info"] as const,
  models: ["models"] as const,
  memory: ["memory"] as const,
  google: ["google"] as const,
  mcp: ["mcp"] as const,
  home: ["home"] as const,
  proxmox: ["proxmox"] as const,
  packages: ["packages"] as const,
  manuals: ["manuals"] as const,
  reminders: ["reminders"] as const,
  trips: ["trips"] as const,
  notifications: ["notifications"] as const,
  schedules: ["schedules"] as const,
  system: ["system"] as const,
  running: ["running"] as const,
  search: (q: string) => ["search", q] as const,
};
