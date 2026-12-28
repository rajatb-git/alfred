import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import { getHome, HomeError, homeRecord, removeHome, saveHome, testHome } from "./connection";
import {
  automateHabit,
  checkHabits,
  dismissHabit,
  habitsState,
  switchHabits,
  undoHabit,
} from "./habits";

const saveSchema = z.object({
  url: z.string().trim().min(1, "Add Home Assistant's address.").max(500),
  token: z.string().trim().max(4096).optional(),
  name: z.string().trim().max(40).optional(),
});

const habitSchema = z.object({ do: z.enum(["automate", "undo", "dismiss", "offer"]) });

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
      const { home, status } = await saveHome(s.db, parsed.data);
      return c.json({ home: homeRecord(home), status });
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

  app.get("/api/habits", async (c) => c.json(await habitsState(s.db)));

  app.put("/api/habits", async (c) => {
    const problem = await switchHabits(s.db, await c.req.json().catch(() => null));
    if (problem) return c.json({ error: problem }, 400);
    await checkHabits(s.db);
    return c.json(await habitsState(s.db));
  });

  app.post("/api/habits/check", async (c) => {
    await checkHabits(s.db);
    return c.json(await habitsState(s.db));
  });

  app.patch("/api/habits/:id", async (c) => {
    const parsed = habitSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Say what to do with it." }, 400);
    const id = c.req.param("id");
    try {
      if (parsed.data.do === "automate") await automateHabit(s.db, id);
      else if (parsed.data.do === "undo") await undoHabit(s.db, id);
      else await dismissHabit(s.db, id, parsed.data.do === "dismiss");
    } catch (error) {
      if (error instanceof HomeError) return c.json({ error: error.message }, 400);
      throw error;
    }
    return c.json(await habitsState(s.db));
  });

  app.delete("/api/home", async (c) => {
    await removeHome(s.db);
    return c.body(null, 204);
  });
};
