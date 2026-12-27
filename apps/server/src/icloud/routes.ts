import type { ICloudState } from "@alfred/shared";
import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import type { Db } from "../db/client";
import { removeICloud, savedICloud, saveICloud } from "./imap";

const saveSchema = z.object({
  email: z.string().trim().email("Write your whole iCloud address, such as name@icloud.com."),
  password: z.string().trim().min(1, "Paste the app-specific password.").max(100),
});

async function state(db: Db): Promise<ICloudState> {
  const saved = await savedICloud(db);
  return { email: saved?.email ?? null, needsSignIn: saved?.needsSignIn ?? false };
}

export const iCloudRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/icloud", async (c) => c.json(await state(s.db)));

  app.put("/api/icloud", async (c) => {
    const parsed = saveSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]!.message }, 400);
    const problem = await saveICloud(s.db, parsed.data.email, parsed.data.password);
    return problem ? c.json({ error: problem }, 400) : c.json(await state(s.db));
  });

  app.delete("/api/icloud", async (c) => {
    await removeICloud(s.db);
    return c.json(await state(s.db));
  });
};
