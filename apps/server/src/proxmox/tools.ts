import os from "node:os";
import type {
  ProxmoxAction,
  ProxmoxBackupResult,
  ProxmoxPowerPreview,
  ProxmoxPowerResult,
  ProxmoxStatusResult,
} from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { registerToolset } from "../agent/toolsets";
import { services } from "../services";
import { callProxmox, getProxmox, ProxmoxError, type SavedProxmox } from "./connection";

/** An entry of /cluster/resources: a server, a machine or a storage. */
type Resource = {
  type: string;
  node: string;
  status?: string;
  vmid?: number;
  name?: string;
  template?: number;
  cpu?: number;
  mem?: number;
  maxmem?: number;
  uptime?: number;
  storage?: string;
  content?: string;
  shared?: number;
  disk?: number;
  maxdisk?: number;
};
type Guest = Resource & { vmid: number; name: string };
type Backup = { vmid?: number; ctime: number };
type Task = { id?: string; starttime: number; status?: string };

const guestField = z
  .union([z.string(), z.number()])
  .describe("The machine's name, such as frigate, or its number when two share a name");

async function connected(): Promise<SavedProxmox> {
  const proxmox = await getProxmox(services().db);
  if (!proxmox) throw new ProxmoxError("Proxmox isn't connected. Connect it in Settings.");
  return proxmox;
}

const isGuest = (item: Resource): item is Guest =>
  (item.type === "lxc" || item.type === "qemu") && !item.template;
const toGB = (bytes = 0) => Math.round((bytes / 1024 ** 3) * 10) / 10;
const percent = (part = 0, whole = 0) => (whole ? Math.round((part / whole) * 100) : 0);
const when = (seconds: number) => new Date(seconds * 1000).toISOString();

function uptimeWords(seconds: number): string {
  if (seconds < 3600) return `${Math.floor(seconds / 60)} minutes`;
  if (seconds < 2 * 86_400) return `${Math.floor(seconds / 3600)} hours`;
  return `${Math.floor(seconds / 86_400)} days`;
}

/** What a server or machine is using; nothing for one that's off. */
const usage = (item: Resource) =>
  item.uptime
    ? {
        cpuPercent: Math.round((item.cpu ?? 0) * 100),
        memoryPercent: percent(item.mem, item.maxmem),
        memoryGB: toGB(item.maxmem),
        uptime: uptimeWords(item.uptime),
      }
    : {};

/** Everything Proxmox knows that Alfred shows: servers, machines, storage and backups. */
async function readStatus(
  proxmox: SavedProxmox,
  signal?: AbortSignal,
): Promise<ProxmoxStatusResult> {
  const all = await callProxmox<Resource[]>(proxmox, "/cluster/resources", { signal });
  const nodes = all.filter((item) => item.type === "node");
  const guests = all.filter(isGuest);
  // Shared storage is listed once for each server.
  const storage = all.filter(
    (item, i) =>
      item.type === "storage" &&
      !(item.shared && all.slice(0, i).some((earlier) => earlier.storage === item.storage)),
  );
  const holdsBackups = (item: Resource) => (item.content ?? "").split(",").includes("backup");
  const problems: string[] = [];

  const lastBackups = new Map<number, { at: string; storage: string }>();
  await Promise.all(
    storage.filter(holdsBackups).map(async (item) => {
      try {
        const kept = await callProxmox<Backup[]>(
          proxmox,
          `/nodes/${item.node}/storage/${item.storage}/content?content=backup`,
          { signal },
        );
        for (const { vmid, ctime } of kept) {
          if (!vmid) continue;
          const known = lastBackups.get(vmid);
          if (!known || known.at < when(ctime)) {
            lastBackups.set(vmid, { at: when(ctime), storage: item.storage! });
          }
        }
      } catch (error) {
        problems.push(`Couldn't read the backups on ${item.storage}: ${(error as Error).message}`);
      }
    }),
  );

  const backupRuns: ProxmoxStatusResult["backupRuns"] = [];
  await Promise.all(
    nodes
      .filter((node) => node.status === "online")
      .map(async ({ node }) => {
        try {
          const tasks = await callProxmox<Task[]>(
            proxmox,
            `/nodes/${node}/tasks?typefilter=vzdump&source=all&limit=5`,
            { signal },
          );
          for (const task of tasks) {
            const guest = guests.find((g) => String(g.vmid) === task.id)?.name;
            const result = task.status || "running";
            backupRuns.push({ at: when(task.starttime), node, guest, result });
          }
        } catch (error) {
          problems.push(`Couldn't read the backup runs on ${node}: ${(error as Error).message}`);
        }
      }),
  );

  return {
    nodes: nodes.map((n) => ({ name: n.node, status: n.status ?? "unknown", ...usage(n) })),
    guests: guests
      .sort((a, b) => a.vmid - b.vmid)
      .map((guest) => ({
        id: guest.vmid,
        name: guest.name,
        type: guest.type === "lxc" ? "container" : "virtual machine",
        node: guest.node,
        status: guest.status ?? "unknown",
        ...usage(guest),
        lastBackup: lastBackups.get(guest.vmid),
      })),
    storage: storage.map((item) => ({
      name: item.storage!,
      node: item.node,
      status: item.status ?? "unknown",
      usedGB: toGB(item.disk),
      totalGB: toGB(item.maxdisk),
      usedPercent: percent(item.disk, item.maxdisk),
      holdsBackups: holdsBackups(item),
    })),
    backupRuns: backupRuns.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5),
    ...(problems.length ? { problems } : {}),
  };
}

/** The one machine with this name or number. Never guesses, as the answer may be switched off. */
async function findGuest(
  proxmox: SavedProxmox,
  wanted: string | number,
  signal?: AbortSignal,
): Promise<Guest> {
  const all = await callProxmox<Resource[]>(proxmox, "/cluster/resources?type=vm", { signal });
  const guests = all.filter(isGuest);
  const text = String(wanted).trim().toLowerCase();
  const found = guests.filter((g) => g.name.toLowerCase() === text || String(g.vmid) === text);
  if (found.length === 1) return found[0]!;
  const list = (some: Guest[]) => some.map((g) => `${g.name} (${g.vmid})`).join(", ");
  throw new ProxmoxError(
    found.length > 1
      ? `More than one machine fits "${wanted}": ${list(found)}. Use the number.`
      : `There's no machine called "${wanted}". There are: ${list(guests)}.`,
  );
}

/**
 * Proxmox only says that it accepted an action, then does it in a task of its own. This waits
 * for that task: true once it worked, false when it's still going, and an error when it failed.
 */
async function waitForTask(
  proxmox: SavedProxmox,
  node: string,
  task: string,
  seconds: number,
): Promise<boolean> {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const { status, exitstatus = "" } = await callProxmox<{ status: string; exitstatus?: string }>(
      proxmox,
      `/nodes/${node}/tasks/${encodeURIComponent(task)}/status`,
    );
    if (status === "stopped") {
      if (exitstatus === "OK" || exitstatus.startsWith("WARNINGS")) return true;
      throw new ProxmoxError(`Proxmox said: ${exitstatus}`);
    }
    if (Date.now() >= until) return false;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/** What a power action is about to do, with a warning when it would silence Alfred itself. */
export async function previewPower(
  proxmox: SavedProxmox,
  wanted: string | number,
  action: ProxmoxAction,
): Promise<ProxmoxPowerPreview> {
  const { vmid: id, name } = await findGuest(proxmox, wanted);
  const short = (host: string) => host.split(".")[0]!.toLowerCase();
  // A container's hostname is its name in Proxmox.
  if (action === "start" || short(name) !== short(os.hostname())) return { id, name };
  const until = action === "reboot" ? "it's back" : "you start it again in Proxmox";
  return { id, name, warning: `Alfred runs on this one, so it will go quiet until ${until}.` };
}

export const proxmoxStatusTool = createTool({
  id: TOOL.proxmoxStatus,
  description:
    "See the Proxmox server: every virtual machine and container with its status, CPU, memory, uptime and last backup, how full each storage is, and how the latest backup runs went. Times are in UTC.",
  inputSchema: z.object({}),
  execute: async (_input, { abortSignal }): Promise<ProxmoxStatusResult> => {
    try {
      return await readStatus(await connected(), abortSignal);
    } catch (error) {
      const { message } = error as Error;
      return { nodes: [], guests: [], storage: [], backupRuns: [], error: message };
    }
  },
});

export const proxmoxPowerTool = createTool({
  id: TOOL.proxmoxPower,
  description:
    "Start, shut down, stop or reboot a virtual machine or container. Use shutdown to turn one off; stop pulls the plug, so only for one that won't shut down. Starting happens straight away; the rest wait for the owner's OK.",
  inputSchema: z.object({
    guest: guestField,
    action: z.enum(["start", "shutdown", "stop", "reboot"]),
  }),
  requireApproval: (input) => input.action !== "start",
  execute: async (input, { abortSignal }): Promise<ProxmoxPowerResult> => {
    try {
      const proxmox = await connected();
      const { node, type, vmid, name } = await findGuest(proxmox, input.guest, abortSignal);
      const task = await callProxmox<string>(
        proxmox,
        `/nodes/${node}/${type}/${vmid}/status/${input.action}`,
        { method: "POST" },
      );
      return { guest: name, finished: await waitForTask(proxmox, node, task, 60) };
    } catch (error) {
      return { error: (error as Error).message };
    }
  },
});

export const proxmoxBackupTool = createTool({
  id: TOOL.proxmoxBackup,
  description:
    "Back up a virtual machine or container now, while it keeps running. It can take minutes: the answer says whether it finished or is still going, and proxmox_status shows how it went.",
  inputSchema: z.object({
    guest: guestField,
    storage: z
      .string()
      .optional()
      .describe("Where to keep it. Leave it out to use the same place as the last backup"),
  }),
  execute: async (input, { abortSignal }): Promise<ProxmoxBackupResult> => {
    try {
      const proxmox = await connected();
      const { node, vmid, name } = await findGuest(proxmox, input.guest, abortSignal);
      let storage = input.storage;
      if (!storage) {
        const status = await readStatus(proxmox, abortSignal);
        const places = new Set(status.storage.filter((s) => s.holdsBackups).map((s) => s.name));
        storage = status.guests.find((guest) => guest.id === vmid)?.lastBackup?.storage;
        if (!storage && places.size === 1) storage = [...places][0];
        if (!storage) {
          throw new ProxmoxError(
            places.size
              ? `Say where to keep it: ${[...places].join(" or ")}.`
              : "Proxmox has no storage set up for backups.",
          );
        }
      }
      const task = await callProxmox<string>(proxmox, `/nodes/${node}/vzdump`, {
        method: "POST",
        // remove: 0 leaves older backups alone.
        body: { vmid: String(vmid), storage, mode: "snapshot", compress: "zstd", remove: "0" },
      });
      return { guest: name, storage, finished: await waitForTask(proxmox, node, task, 10) };
    } catch (error) {
      return { error: (error as Error).message };
    }
  },
});

registerToolset({
  id: "proxmox",
  // "Such as the homeassistant VM", as small models otherwise take that for the house.
  summary:
    "any VM, container, server or backup, whatever its name, such as the homeassistant VM: what's up or down, start, stop, turn off, reboot, back up, whether backups worked, and how full the disks are",
  words: /\b(proxmox|vms?|virtual machines?|lxcs?|servers?|back ?ups?|backed up)\b/i,
  describe: () =>
    "proxmox_*: the owner's Proxmox server, which Alfred runs on. proxmox_status shows everything on it; look there first for the exact name of a machine. proxmox_power starts, shuts down, stops or reboots one, and proxmox_backup backs one up. A stopped machine may be off on purpose, so say it's stopped, not broken. Starting and backing up happen straight away; the rest wait for the owner's OK.",
  tools: async () => {
    if (!(await getProxmox(services().db))) return {};
    return {
      [TOOL.proxmoxStatus]: proxmoxStatusTool,
      [TOOL.proxmoxPower]: proxmoxPowerTool,
      [TOOL.proxmoxBackup]: proxmoxBackupTool,
    };
  },
});
