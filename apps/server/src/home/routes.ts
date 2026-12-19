import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import { getHome, HomeError, homeRecord, removeHome, saveHome, testHome } from "./connection";

const saveSchema = z.object({
  url: z.string().trim().min(1, "Add Home Assistant's address.").max(500),
  token: z.string().trim().max(4096).optional(),
  name: z.string().trim().max(40).optional(),
});

export const homeRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/home", async (c) => {
    const home = await getHome(s.db);
    return c.json({ home: home ? homeRecord(home) : null });
  });

  // Connects, or changes the address, name or token, then checks that it works.
  app.put("/api/home", async (c) => {
    const parsed = saveSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Check the form." }, 400);
    }
    try {
      const home = await saveHome(s.db, parsed.data);
      return c.json({ home: homeRecord(home), status: await testHome(home) });
    } catch (error) {
      if (error instanceof HomeError) return c.json({ error: error.message }, 400);
      throw error;
    }
  });

  app.post("/api/home/test", async (c) => {
    const home = await getHome(s.db);
    if (!home) return c.json({ error: "Home Assistant isn't connected." }, 404);
    return c.json(await testHome(home));
  });

  app.delete("/api/home", async (c) => {
    await removeHome(s.db);
    return c.body(null, 204);
  });
};
