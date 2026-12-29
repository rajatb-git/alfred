import { stat, statfs } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LoadedModel, SystemLive, SystemStatus } from "@alfred/shared";
import { VERSION } from "../app";
import { one } from "../db/client";
import { hasModelOverride } from "../models/registry";
import { listenerStatus } from "../notifications/listener";
import { getNotifications } from "../notifications/store";
import { getProxmox } from "../proxmox/connection";
import type { Services } from "../services";
import { getSetting, SETTING } from "../settings/store";

const SAMPLE_MS = 250;
const startedAt = Date.now();

function cpuTicks() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq + cpu.times.idle;
  }
  return { idle, total };
}

async function ollamaGet<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return response.ok ? ((await response.json()) as T) : null;
  } catch {
    return null;
  }
}

async function ollamaLoaded(baseUrl: string): Promise<SystemLive["ollama"]> {
  // A stand-in model answers in tests; there's no Ollama to ask.
  if (hasModelOverride()) return { reachable: false, loaded: [] };
  const ps = await ollamaGet<{ models?: { name: string; size?: number; size_vram?: number }[] }>(
    `${baseUrl}/api/ps`,
  );
  if (!ps) return { reachable: false, loaded: [] };
  const loaded: LoadedModel[] = (ps.models ?? []).map((model) => ({
    name: model.name,
    size: model.size ?? 0,
    vram: model.size_vram ?? 0,
  }));
  return { reachable: true, loaded };
}

/** The use that changes from second to second, measured over a quarter of a second. */
export async function liveStatus(s: Services): Promise<SystemLive> {
  const before = cpuTicks();
  const alfredBefore = process.cpuUsage();
  const [ollama] = await Promise.all([
    ollamaLoaded(s.config.ollamaUrl),
    new Promise((resolve) => setTimeout(resolve, SAMPLE_MS)),
  ]);
  const after = cpuTicks();
  const alfred = process.cpuUsage(alfredBefore);
  const cores = os.cpus().length;
  const busy = after.total - before.total - (after.idle - before.idle);
  const total = after.total - before.total;
  // cpuUsage is in microseconds; the sample may have run a little longer than SAMPLE_MS.
  const alfredPercent = ((alfred.user + alfred.system) / 1000 / SAMPLE_MS / cores) * 100;
  return {
    cpu: {
      percent: total > 0 ? Math.round((busy / total) * 100) : 0,
      cores,
      load: os.loadavg().map((n) => Math.round(n * 100) / 100),
    },
    memory: { total: os.totalmem(), used: os.totalmem() - os.freemem() },
    alfred: {
      memory: process.memoryUsage.rss(),
      cpuPercent: Math.min(100, Math.round(alfredPercent)),
    },
    ollama,
  };
}

async function fileSize(file: string): Promise<number> {
  return stat(file).then(
    (info) => info.size,
    () => 0,
  );
}

const count = async (s: Services, sql: string) =>
  Number((await one<{ n: number }>(s.db, sql))?.n ?? 0);

/** Everything the Infrastructure page shows. */
export async function systemStatus(s: Services): Promise<SystemStatus> {
  const dataDir = s.config.dataDir;
  const databases = ["alfred.db", "alfred.db-wal", "mastra.db", "mastra.db-wal"];
  const [live, disk, sizes, uploads, version, notifications, home] = await Promise.all([
    liveStatus(s),
    statfs(dataDir).then(
      (fs) => ({ path: dataDir, total: fs.blocks * fs.bsize, free: fs.bavail * fs.bsize }),
      () => null,
    ),
    Promise.all(databases.map((name) => fileSize(path.join(dataDir, name)))),
    one<{ n: number; bytes: number | null }>(
      s.db,
      "SELECT COUNT(*) AS n, SUM(size) AS bytes FROM uploads",
    ),
    hasModelOverride() ? null : ollamaGet<{ version: string }>(`${s.config.ollamaUrl}/api/version`),
    getNotifications(s.db),
    getSetting(s.db, SETTING.homeAssistant),
  ]);
  return {
    ...live,
    host: {
      hostname: os.hostname(),
      os: `${os.type()} ${os.release()}`,
      uptime: Math.round(os.uptime()),
      alfredUptime: Math.round((Date.now() - startedAt) / 1000),
      node: process.version,
      version: VERSION,
    },
    disk,
    data: {
      database: sizes.reduce((sum, size) => sum + size, 0),
      uploads: Number(uploads?.bytes ?? 0),
      uploadCount: Number(uploads?.n ?? 0),
      chats: await count(s, "SELECT COUNT(*) AS n FROM threads"),
      messages: await count(s, "SELECT COUNT(*) AS n FROM messages"),
      memories: await count(s, "SELECT COUNT(*) AS n FROM memory_facts"),
    },
    ollamaInfo: { url: s.config.ollamaUrl, version: version?.version ?? null },
    connections: {
      googleAccounts: await count(s, "SELECT COUNT(*) AS n FROM google_accounts"),
      mcpServers: await count(s, "SELECT COUNT(*) AS n FROM mcp_servers WHERE enabled = 1"),
      homeAssistant: Boolean(home),
      proxmox: Boolean(await getProxmox(s.db)),
      broker: notifications?.brokerUrl ? listenerStatus() : null,
      pushDevices: await count(s, "SELECT COUNT(*) AS n FROM push_subscriptions"),
      schedules: await count(s, "SELECT COUNT(*) AS n FROM schedules WHERE enabled = 1"),
    },
  };
}
