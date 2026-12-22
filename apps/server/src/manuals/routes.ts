import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import { findManual, saveManual } from "./save";
import { listManuals, removeManual } from "./store";

const saveSchema = z.object({
  product: z.string().trim().min(2, "Say what the product is.").max(80),
  model: z.string().trim().min(2, "Add the make and model.").max(80),
  // With neither an address nor a file, Alfred looks for the manual itself.
  url: z.string().trim().max(2000).optional(),
  uploadId: z.string().max(60).optional(),
});

export const manualRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/manuals", async (c) => c.json(await listManuals(s.db)));

  app.post("/api/manuals", async (c) => {
    const parsed = saveSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, 400);
    }
    const { url, uploadId } = parsed.data;
    const result = await (url || uploadId ? saveManual : findManual)(parsed.data);
    return c.json(result, result.error ? 400 : 201);
  });

  app.delete("/api/manuals/:id", async (c) => {
    const removed = await removeManual(s.db, s.config.dataDir, c.req.param("id"));
    return removed ? c.body(null, 204) : c.json({ error: "No such manual" }, 404);
  });
};
