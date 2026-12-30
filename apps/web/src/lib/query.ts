import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";

export const queryClient = new QueryClient({
  defaultOptions: {
    // Alfred is on the home network and keeps trips on the phone, so what the browser thinks of
    // the internet doesn't matter: ask, and see.
    mutations: { networkMode: "always" },
    queries: {
      networkMode: "always",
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
  bills: ["bills"] as const,
  icloud: ["icloud"] as const,
  returns: ["returns"] as const,
  tax: ["tax"] as const,
  replies: ["replies"] as const,
  brief: ["brief"] as const,
  watching: ["watching"] as const,
  checkup: ["checkup"] as const,
  habits: ["habits"] as const,
  money: ["money"] as const,
  misreads: ["misreads"] as const,
  spending: ["spending"] as const,
  manuals: ["manuals"] as const,
  shows: ["shows"] as const,
  showsKey: ["shows-key"] as const,
  reminders: ["reminders"] as const,
  trips: ["trips"] as const,
  flightStatus: ["flight-status"] as const,
  travelTime: ["travel-time"] as const,
  notifications: ["notifications"] as const,
  schedules: ["schedules"] as const,
  system: ["system"] as const,
  running: ["running"] as const,
  search: (q: string) => ["search", q] as const,
};
