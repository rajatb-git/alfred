import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import { addReminder, hasReminder, listReminders, removeReminder } from "./store";

const reminderSchema = z.object({
  text: z.string().trim().min(1, "Write what to remind you of.").max(300),
  starts: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/, "Pick a day and a time."),
  timezone: z.string().transform((zone) => safeTimezone(zone)),
  every: z.number().int().min(1).max(100).optional(),
  unit: z.enum(["day", "weekday", "week", "month", "year"]).optional(),
  days: z.array(z.number().int().min(0).max(6)).min(1, "Pick at least one day.").optional(),
});

export const reminderRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/reminders", async (c) => c.json(await listReminders(s.db)));

  app.post("/api/reminders", async (c) => {
    const parsed = reminderSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message }, 400);
    const reminder = await addReminder(s.db, parsed.data);
    return reminder
      ? c.json(reminder, 201)
      : c.json({ error: "That time has passed. Pick a later one." }, 400);
  });

  app.put("/api/reminders/:id", async (c) => {
    const parsed = reminderSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message }, 400);
    const id = c.req.param("id");
    if (!(await hasReminder(s.db, id))) return c.json({ error: "No such reminder" }, 404);
    const reminder = await addReminder(s.db, parsed.data, id);
    return reminder
      ? c.json(reminder)
      : c.json({ error: "That time has passed. Pick a later one." }, 400);
  });

  app.delete("/api/reminders/:id", async (c) =>
    (await removeReminder(s.db, c.req.param("id")))
      ? c.body(null, 204)
      : c.json({ error: "No such reminder" }, 404),
  );
};
