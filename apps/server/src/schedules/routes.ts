import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import { runSchedule } from "./run";
import {
  createSchedule,
  deleteSchedule,
  getSchedule,
  listSchedules,
  updateSchedule,
} from "./store";

const scheduleSchema = z.object({
  name: z.string().trim().min(1, "Give it a name.").max(80),
  prompt: z.string().trim().min(1, "Write what Alfred should do.").max(4000),
  repeat: z.enum(["day", "weekdays", "week", "hour"]),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time such as 07:30."),
  weekday: z.number().int().min(0).max(6),
  timezone: z.string().transform((zone) => safeTimezone(zone)),
  enabled: z.boolean(),
  onlyWhenNeeded: z.boolean().default(false),
});

export const scheduleRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/schedules", async (c) => c.json(await listSchedules(s.db)));

  app.post("/api/schedules", async (c) => {
    const parsed = scheduleSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message }, 400);
    return c.json(await createSchedule(s.db, parsed.data), 201);
  });

  app.put("/api/schedules/:id", async (c) => {
    const parsed = scheduleSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message }, 400);
    const saved = await updateSchedule(s.db, c.req.param("id"), parsed.data);
    return saved ? c.json(saved) : c.json({ error: "No such schedule" }, 404);
  });

  app.delete("/api/schedules/:id", async (c) =>
    (await deleteSchedule(s.db, c.req.param("id")))
      ? c.body(null, 204)
      : c.json({ error: "No such schedule" }, 404),
  );

  // Runs it now, whatever its time; answers with the chat it's writing in.
  app.post("/api/schedules/:id/run", async (c) => {
    const schedule = await getSchedule(s.db, c.req.param("id"));
    if (!schedule) return c.json({ error: "No such schedule" }, 404);
    const { chatId, done } = await runSchedule(s, schedule);
    void done.catch((error) => console.error("[alfred] a scheduled prompt failed:", error));
    return c.json({ chatId });
  });
};
