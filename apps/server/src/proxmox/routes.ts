import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import {
  getProxmox,
  ProxmoxError,
  proxmoxRecord,
  removeProxmox,
  saveProxmox,
  testProxmox,
} from "./connection";
import { previewPower } from "./tools";

const saveSchema = z.object({
  url: z.string().trim().min(1, "Add Proxmox's address.").max(500),
  tokenId: z
    .string()
    .trim()
    .regex(/^[^\s@!=]+@[^\s@!=]+![\w.-]+$/, "The token ID looks like alfred@pve!alfred.")
    .max(200),
  secret: z.string().trim().max(200).optional(),
});

const previewSchema = z.object({
  guest: z.string().min(1).max(200),
  action: z.enum(["start", "shutdown", "stop", "reboot"]),
});

export const proxmoxRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/proxmox", async (c) => {
    const proxmox = await getProxmox(s.db);
    return c.json({ proxmox: proxmox ? proxmoxRecord(proxmox) : null });
  });

  // Connects, or changes the connection. Nothing is saved unless it works.
  app.put("/api/proxmox", async (c) => {
    const parsed = saveSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, 400);
    }
    try {
      const { proxmox, status } = await saveProxmox(s.db, parsed.data);
      return c.json({ proxmox: proxmoxRecord(proxmox), status });
    } catch (error) {
      if (error instanceof ProxmoxError) return c.json({ error: error.message }, 400);
      throw error;
    }
  });

  app.post("/api/proxmox/test", async (c) => {
    const proxmox = await getProxmox(s.db);
    if (!proxmox) return c.json({ error: "Proxmox isn't connected." }, 404);
    return c.json(await testProxmox(proxmox));
  });

  // Which machine an action that's waiting for an OK is about, for its card.
  app.get("/api/proxmox/power-preview", async (c) => {
    const parsed = previewSchema.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "Say which machine and what to do." }, 400);
    const proxmox = await getProxmox(s.db);
    if (!proxmox) return c.json({ error: "Proxmox isn't connected." }, 404);
    try {
      return c.json(await previewPower(proxmox, parsed.data.guest, parsed.data.action));
    } catch (error) {
      if (error instanceof ProxmoxError) return c.json({ error: error.message }, 400);
      throw error;
    }
  });

  app.delete("/api/proxmox", async (c) => {
    await removeProxmox(s.db);
    return c.body(null, 204);
  });
};
