import type { NotificationsResponse } from "@alfred/shared";
import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import { handleMessage } from "./handle";
import { listenerStatus, startListening } from "./listener";
import { getNotifications, listLog, notificationsRecord, saveNotifications } from "./store";

const sourceSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, "Give each source a name.").max(80),
  topic: z.string().trim().min(1, "Give each source a topic.").max(200),
  kind: z.enum(["frigate", "plain"]),
  rules: z.string().max(2000).default(""),
  homeAssistant: z.boolean().default(false),
});

const settingsSchema = z.object({
  brokerUrl: z
    .string()
    .trim()
    .regex(/^(mqtts?|wss?):\/\/\S+$/, "Use an mqtt:// or mqtts:// address."),
  username: z.string().trim().max(200).default(""),
  password: z.string().max(500).optional(),
  sources: z.array(sourceSchema).max(20),
  phone: z.string().trim().max(120).default(""),
  timezone: z.string().max(80).default("UTC"),
});

export const notificationRoutes: ProtectedRoutes = (app, s) => {
  const current = async (): Promise<NotificationsResponse> => {
    const saved = await getNotifications(s.db);
    return { settings: saved ? notificationsRecord(saved) : null, status: listenerStatus() };
  };

  app.get("/api/notifications", async (c) => c.json(await current()));

  app.put("/api/notifications", async (c) => {
    const parsed = settingsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, 400);
    }
    await saveNotifications(s.db, parsed.data);
    await startListening(s.db);
    return c.json(await current());
  });

  // Runs a pasted message through a source as if it came from the broker.
  app.post("/api/notifications/test", async (c) => {
    const body = z
      .object({ sourceId: z.string(), payload: z.string().min(1).max(20_000) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Pick a source and paste a message." }, 400);
    const saved = await getNotifications(s.db);
    const source = saved?.sources.find((source) => source.id === body.data.sourceId);
    if (!source) return c.json({ error: "That source isn't saved." }, 400);
    const topic = source.topic.replace(/\/#$/, "").replace(/\+/g, "test");
    const entry = await handleMessage(s.db, topic, body.data.payload, source.id);
    if (!entry) {
      return c.json(
        {
          error:
            source.kind === "frigate"
              ? "Nothing new to notify: Frigate reviews are notified when they start, and once more for a new kind of object. Use a new review id."
              : "That source didn't take this message.",
        },
        400,
      );
    }
    return c.json(entry);
  });

  app.get("/api/notifications/log", async (c) => c.json(await listLog(s.db)));
};
