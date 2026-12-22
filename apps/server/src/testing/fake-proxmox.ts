import os from "node:os";
import { type ProxmoxNetwork, setProxmoxNetwork } from "../proxmox/connection";

const GB = 1024 ** 3;
const now = () => Math.floor(Date.now() / 1000);

/**
 * A pretend Proxmox server, "pve", with five machines, one of them named like this computer, as
 * the container Alfred runs in would be. Two share the name "test". Starting "broken" fails.
 */
export function createFakeProxmox({ secret }: { secret?: string } = {}) {
  const guest = (vmid: number, name: string, type: string, status: string) => ({
    type,
    vmid,
    name,
    status,
    node: "pve",
    cpu: 0.12,
    mem: GB,
    maxmem: 4 * GB,
    uptime: status === "running" ? 3 * 86_400 : 0,
  });
  const guests = [
    guest(101, "frigate", "lxc", "running"),
    guest(102, "homeassistant", "qemu", "running"),
    guest(103, "broken", "lxc", "stopped"),
    guest(104, "test", "lxc", "stopped"),
    guest(105, "test", "qemu", "stopped"),
    guest(110, os.hostname(), "lxc", "running"),
  ];
  const storage = [
    { storage: "local", content: "iso,vztmpl,backup", disk: 20 * GB, maxdisk: 100 * GB },
    { storage: "backups", content: "backup", disk: 850 * GB, maxdisk: 1000 * GB },
  ].map((item) => ({ ...item, type: "storage", node: "pve", status: "available" }));
  const backups = [{ vmid: 101, ctime: now() - 86_400, storage: "backups" }];
  const runs = [{ id: "", starttime: now() - 86_400, status: "job errors", type: "vzdump" }];
  const tasks = new Map<string, string>();
  /** Every change asked for, such as `POST /nodes/pve/lxc/101/status/reboot`. */
  const calls: { path: string; body: Record<string, string> }[] = [];

  const answer = (data: unknown) => Response.json({ data });
  const refuse = (status: number, statusText: string) =>
    new Response(JSON.stringify({ data: null }), { status, statusText });

  const network: ProxmoxNetwork = {
    readCertificate: async () => "the certificate from connecting",
    request: async (address, { method, headers, body }) => {
      const given = headers.authorization ?? "";
      if (given.endsWith("=wrong-secret") || (secret && !given.endsWith(`=${secret}`))) {
        return refuse(401, "invalid token value!");
      }
      const url = new URL(address);
      const path = url.pathname.replace("/api2/json", "");
      const finish = (type: string, result: string) => {
        const id = `UPID:pve:${tasks.size}:${type}:alfred@pve!alfred:`;
        tasks.set(id, result);
        return answer(id);
      };
      if (method === "POST") {
        const input = Object.fromEntries(new URLSearchParams(body));
        calls.push({ path, body: input });
        if (path.endsWith("/vzdump")) {
          backups.push({ vmid: Number(input.vmid), ctime: now(), storage: input.storage! });
          runs.unshift({ id: input.vmid!, starttime: now(), status: "OK", type: "vzdump" });
          return finish("vzdump", "OK");
        }
        const [, vmid, action] = /\/(\d+)\/status\/(\w+)$/.exec(path) ?? [];
        const target = guests.find((g) => String(g.vmid) === vmid);
        if (!target) return refuse(500, "Configuration file does not exist");
        if (target.name === "broken") return finish(action!, "startup for container failed");
        target.status = action === "start" || action === "reboot" ? "running" : "stopped";
        target.uptime = target.status === "running" ? 60 : 0;
        return finish(action!, "OK");
      }
      if (path === "/version") return answer({ version: "9.1.2" });
      if (path === "/cluster/resources") {
        if (url.searchParams.get("type") === "vm") return answer(guests);
        const node = { type: "node", node: "pve", status: "online", uptime: 9 * 86_400 };
        return answer([
          { ...node, cpu: 0.07, mem: 20 * GB, maxmem: 64 * GB },
          ...guests,
          ...storage,
        ]);
      }
      const kept = /\/storage\/(\w+)\/content$/.exec(path)?.[1];
      if (kept) return answer(backups.filter((backup) => backup.storage === kept));
      if (path.endsWith("/tasks")) return answer(runs);
      const task = decodeURIComponent(/\/tasks\/([^/]+)\/status$/.exec(path)?.[1] ?? "");
      if (tasks.has(task)) return answer({ status: "stopped", exitstatus: tasks.get(task) });
      return refuse(501, "Method not implemented");
    },
  };
  return { network, calls, guests };
}

/** Fake mode: any Proxmox address is the pretend one; a secret of `wrong-secret` is refused. */
export function installFakeProxmox(): void {
  setProxmoxNetwork(createFakeProxmox().network);
}
