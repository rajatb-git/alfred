import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import { findManual, saveManual } from "./save";
import { addManual, listManuals, removeManual, setDates } from "./store";
import { markDone, removeUpkeep, setUpkeep, suggestUpkeep } from "./upkeep";

const saveSchema = z.object({
  product: z.string().trim().min(2, "Say what the product is.").max(80),
  model: z.string().trim().min(2, "Add the make and model.").max(80),
  // With neither an address nor a file, Alfred looks for the manual itself.
  url: z.string().trim().max(2000).optional(),
  uploadId: z.string().max(60).optional(),
  /** Keeps the product without a manual. */
  noManual: z.boolean().default(false),
});

const dateField = z.string().regex(/^\d{4}-\d\d-\d\d$/, "Pick a day.");
const datesSchema = z.object({
  boughtOn: dateField.nullable().optional(),
  warrantyUntil: dateField.nullable().optional(),
});
const upkeepSchema = z.object({
  task: z.string().trim().min(3, "Say what to do.").max(80),
  every: z.number().int().min(1).max(100),
  unit: z.enum(["day", "week", "month", "year"]),
  lastDone: dateField.optional(),
  timezone: z.string().transform((zone) => safeTimezone(zone)),
});

export const manualRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/manuals", async (c) => c.json(await listManuals(s.db)));

  app.post("/api/manuals", async (c) => {
    const parsed = saveSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, 400);
    }
    const { url, uploadId, noManual } = parsed.data;
    if (noManual) return c.json({ manual: await addManual(s.db, parsed.data) }, 201);
    const result = await (url || uploadId ? saveManual : findManual)(parsed.data);
    return c.json(result, result.error ? 400 : 201);
  });

  app.delete("/api/manuals/:id", async (c) => {
    const removed = await removeManual(s.db, s.config.dataDir, c.req.param("id"));
    return removed ? c.body(null, 204) : c.json({ error: "No such manual" }, 404);
  });

  app.patch("/api/manuals/:id", async (c) => {
    const parsed = datesSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message }, 400);
    const manual = await setDates(s.db, c.req.param("id"), parsed.data);
    return manual ? c.json(manual) : c.json({ error: "No such product" }, 404);
  });

  // What the manual says to do regularly, for the owner to pick from.
  app.get("/api/manuals/:id/suggestions", async (c) => {
    const manual = (await listManuals(s.db)).find((m) => m.id === c.req.param("id"));
    return manual ? c.json(await suggestUpkeep(manual)) : c.json({ error: "No such product" }, 404);
  });

  app.post("/api/manuals/:id/upkeep", async (c) => {
    const parsed = upkeepSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message }, 400);
    const manual = (await listManuals(s.db)).find((m) => m.id === c.req.param("id"));
    if (!manual) return c.json({ error: "No such product" }, 404);
    return c.json(await setUpkeep(s.db, manual, parsed.data), 201);
  });

  app.post("/api/upkeep/:id/done", async (c) => {
    const upkeep = await markDone(s.db, c.req.param("id"));
    return upkeep ? c.json(upkeep) : c.json({ error: "No such upkeep" }, 404);
  });

  app.delete("/api/upkeep/:id", async (c) =>
    (await removeUpkeep(s.db, c.req.param("id")))
      ? c.body(null, 204)
      : c.json({ error: "No such upkeep" }, 404),
  );
};
