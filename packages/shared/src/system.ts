import type { NotificationStatus } from "./notifications";

/** A model Ollama holds in memory, with how much of it sits on the graphics card. */
export type LoadedModel = { name: string; size: number; vram: number };

/** What changes from second to second: the debug panel asks for this every few seconds. */
export type SystemLive = {
  cpu: { percent: number; cores: number; load: number[] };
  memory: { total: number; used: number };
  /** Alfred's own process: memory in bytes, and its share of all the cores. */
  alfred: { memory: number; cpuPercent: number };
  ollama: { reachable: boolean; loaded: LoadedModel[] };
};

/** Everything the Infrastructure page shows. Sizes are in bytes, times in seconds. */
export type SystemStatus = SystemLive & {
  host: {
    hostname: string;
    os: string;
    uptime: number;
    alfredUptime: number;
    node: string;
    version: string;
  };
  /** The disk the data folder is on. */
  disk: { path: string; total: number; free: number } | null;
  data: {
    database: number;
    uploads: number;
    uploadCount: number;
    chats: number;
    messages: number;
    memories: number;
  };
  ollamaInfo: { url: string; version: string | null };
  connections: {
    googleAccounts: number;
    mcpServers: number;
    homeAssistant: boolean;
    proxmox: boolean;
    broker: NotificationStatus | null;
    pushDevices: number;
    schedules: number;
  };
};
