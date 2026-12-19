import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import { addFact, deleteFact, listFacts, updateFact } from "./store";

export const memoryRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/memory", async (c) => c.json(await listFacts(s.db)));

  app.post("/api/memory", async (c) => {
    const body = z
      .object({ fact: z.string().min(1).max(500), category: z.string().max(40).optional() })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Write the fact first" }, 400);
    const { fact } = await addFact(s.db, body.data.fact, body.data.category);
    return c.json(fact, 201);
  });

  app.patch("/api/memory/:id", async (c) => {
    const body = z
      .object({
        fact: z.string().min(1).max(500).optional(),
        category: z.string().max(40).nullable().optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Invalid update" }, 400);
    const fact = await updateFact(s.db, c.req.param("id"), body.data);
    return fact ? c.json(fact) : c.json({ error: "No such memory" }, 404);
  });

  app.delete("/api/memory/:id", async (c) => {
    const deleted = await deleteFact(s.db, c.req.param("id"));
    return deleted ? c.body(null, 204) : c.json({ error: "No such memory" }, 404);
  });
};
