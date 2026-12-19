import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import { run } from "../db/client";
import { nowIso } from "../lib/ids";

const body = z.object({
  messageId: z.string().min(1).max(200),
  threadId: z.string().max(200).optional(),
  rating: z.enum(["up", "down"]),
  comment: z.string().max(2000).optional(),
});

export const feedbackRoutes: ProtectedRoutes = (app, s) => {
  app.post("/api/feedback", async (c) => {
    const parsed = body.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid feedback" }, 400);
    const { messageId, threadId, rating, comment } = parsed.data;
    await run(
      s.db,
      `INSERT INTO feedback (message_id, thread_id, rating, comment, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(message_id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment`,
      [messageId, threadId ?? null, rating, comment ?? null, nowIso()],
    );
    return c.json({ ok: true });
  });
};
