import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import {
  addSubscription,
  countSubscriptions,
  pushKeys,
  removeSubscription,
  sendPush,
} from "./push";

const subscriptionSchema = z.object({
  endpoint: z.string().url().startsWith("https://"),
  keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }),
});

export const pushRoutes: ProtectedRoutes = (app, s) => {
  // The public key a browser needs to subscribe, and how many devices have.
  app.get("/api/push", async (c) => {
    const { publicKey } = await pushKeys(s.db);
    return c.json({ publicKey, devices: await countSubscriptions(s.db) });
  });

  app.post("/api/push/subscriptions", async (c) => {
    const parsed = subscriptionSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "That isn't a push subscription." }, 400);
    await addSubscription(s.db, parsed.data, c.req.header("user-agent")?.slice(0, 300) ?? "");
    return c.json({ devices: await countSubscriptions(s.db) });
  });

  app.delete("/api/push/subscriptions", async (c) => {
    const body = z.object({ endpoint: z.string() }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Say which subscription." }, 400);
    await removeSubscription(s.db, body.data.endpoint);
    return c.json({ devices: await countSubscriptions(s.db) });
  });

  app.post("/api/push/test", async (c) => {
    const result = await sendPush(s.db, {
      title: "Alfred",
      body: "Notifications reach this device.",
      url: "/settings/notifications",
      tag: "test",
    });
    return c.json(result, result.sent ? 200 : 400);
  });
};
