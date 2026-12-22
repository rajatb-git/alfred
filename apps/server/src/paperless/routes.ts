import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import {
  getPaperless,
  PaperlessError,
  paperlessRecord,
  removePaperless,
  savePaperless,
  testPaperless,
} from "./connection";

const saveSchema = z.object({
  url: z.string().trim().min(1, "Add Paperless's address.").max(500),
  token: z.string().trim().max(200).optional(),
});

export const paperlessRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/paperless", async (c) => {
    const paperless = await getPaperless(s.db);
    return c.json({ paperless: paperless ? paperlessRecord(paperless) : null });
  });

  // Connects, or changes the connection. Nothing is saved unless it works.
  app.put("/api/paperless", async (c) => {
    const parsed = saveSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, 400);
    }
    try {
      const { paperless, status } = await savePaperless(s.db, parsed.data);
      return c.json({ paperless: paperlessRecord(paperless), status });
    } catch (error) {
      if (error instanceof PaperlessError) return c.json({ error: error.message }, 400);
      throw error;
    }
  });

  app.post("/api/paperless/test", async (c) => {
    const paperless = await getPaperless(s.db);
    if (!paperless) return c.json({ error: "Paperless isn't connected." }, 404);
    return c.json(await testPaperless(paperless));
  });

  app.delete("/api/paperless", async (c) => {
    await removePaperless(s.db);
    return c.body(null, 204);
  });
};
