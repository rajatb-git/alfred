import type { TaxState } from "@alfred/shared";
import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import type { Db } from "../db/client";
import { runLook, type SavedWatch, switchLook, watchState } from "../google/gmail/watch";
import { todayIn } from "../manuals/upkeep";
import { getSetting, SETTING } from "../settings/store";
import { lookForTaxPapers } from "./check";
import { allPapers, keepPaper, listPapers, savePaper, taxYear } from "./store";

const addSchema = z.object({
  payer: z.string().trim().min(1, "Write who it's from.").max(80),
  form: z.string().trim().max(40),
});
const changeSchema = z.object({
  isReady: z.boolean().optional(),
  isHidden: z.boolean().optional(),
});

const today = async (db: Db) =>
  todayIn((await getSetting<SavedWatch>(db, SETTING.tax))?.timezone ?? "UTC");

const state = async (db: Db): Promise<TaxState> => ({
  ...(await watchState(db, SETTING.tax)),
  ...(await listPapers(db, await today(db))),
});

export const taxRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/tax", async (c) => c.json(await state(s.db)));

  app.put("/api/tax", async (c) => {
    const body = await c.req.json().catch(() => null);
    const problem = await switchLook(s.db, SETTING.tax, lookForTaxPapers, body);
    return problem ? c.json({ error: problem }, 400) : c.json(await state(s.db));
  });

  app.post("/api/tax/check", async (c) => {
    await runLook(s.db, SETTING.tax, lookForTaxPapers);
    return c.json(await state(s.db));
  });

  app.post("/api/tax/papers", async (c) => {
    const parsed = addSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]!.message }, 400);
    const { payer, form } = parsed.data;
    const year = taxYear(await today(s.db));
    await savePaper(s.db, { payer, year, forms: form ? [form.toUpperCase()] : [] });
    return c.json(await state(s.db));
  });

  // Not every form comes by email, and not every payer sends one again.
  app.patch("/api/tax/papers/:id", async (c) => {
    const parsed = changeSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Say what to change." }, 400);
    const paper = (await allPapers(s.db)).find(({ id }) => id === c.req.param("id"));
    if (!paper) return c.json({ error: "That form isn't on the list any more." }, 404);
    const { isReady, isHidden } = parsed.data;
    if (isReady !== undefined) paper.readyOn = isReady ? await today(s.db) : undefined;
    if (isHidden !== undefined) paper.isHidden = isHidden;
    await keepPaper(s.db, paper);
    return c.json(await state(s.db));
  });
};
