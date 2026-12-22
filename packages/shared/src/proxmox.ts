/** The Proxmox server as Settings shows it. Its secret never leaves the server. */
export type ProxmoxRecord = {
  /** The address Alfred calls, as https://192.168.1.10:8006. */
  url: string;
  /** Such as alfred@pve!alfred. */
  tokenId: string;
  connectedAt: string;
};

export type ProxmoxCheck = {
  ok: boolean;
  error?: string;
  version?: string;
  guests?: number;
  checkedAt: string;
};

export type ProxmoxGuest = {
  id: number;
  name: string;
  type: "container" | "virtual machine";
  node: string;
  /** Such as running or stopped. */
  status: string;
  cpuPercent?: number;
  memoryPercent?: number;
  memoryGB?: number;
  uptime?: string;
  /** The newest backup kept on any backup storage. */
  lastBackup?: { at: string; storage: string };
};

export type ProxmoxStatusResult = {
  nodes: {
    name: string;
    status: string;
    cpuPercent?: number;
    memoryPercent?: number;
    memoryGB?: number;
    uptime?: string;
  }[];
  guests: ProxmoxGuest[];
  storage: {
    name: string;
    node: string;
    status: string;
    usedGB: number;
    totalGB: number;
    usedPercent: number;
    holdsBackups: boolean;
  }[];
  /** The latest backup runs, newest first; result is OK, running, or what went wrong. */
  backupRuns: { at: string; node: string; guest?: string; result: string }[];
  /** Parts Proxmox didn't answer for. */
  problems?: string[];
  error?: string;
};

export type ProxmoxAction = "start" | "shutdown" | "stop" | "reboot";

export type ProxmoxPowerResult = {
  guest?: string;
  /** False when Proxmox was still at it when Alfred stopped waiting. */
  finished?: boolean;
  error?: string;
};

export type ProxmoxBackupResult = ProxmoxPowerResult & { storage?: string };

/** What a power action would do, for the card that asks. */
export type ProxmoxPowerPreview = { id: number; name: string; warning?: string };
