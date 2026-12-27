import type { ReturnsState } from "@alfred/shared";
import type { ProtectedRoutes } from "../app";
import type { Db } from "../db/client";
import { runLook, type SavedWatch, switchLook, watchState } from "../google/gmail/watch";
import { todayIn } from "../manuals/upkeep";
import { getSetting, SETTING } from "../settings/store";
import { lookForReturns } from "./check";
import { allReturns, keepReturn, listReturns } from "./store";

async function state(db: Db): Promise<ReturnsState> {
  const timezone = (await getSetting<SavedWatch>(db, SETTING.returns))?.timezone ?? "UTC";
  return {
    ...(await watchState(db, SETTING.returns)),
    returns: await listReturns(db, todayIn(timezone)),
  };
}

export const returnRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/returns", async (c) => c.json(await state(s.db)));

  app.put("/api/returns", async (c) => {
    const body = await c.req.json().catch(() => null);
    const problem = await switchLook(s.db, SETTING.returns, lookForReturns, body);
    return problem ? c.json({ error: problem }, 400) : c.json(await state(s.db));
  });

  app.post("/api/returns/check", async (c) => {
    await runLook(s.db, SETTING.returns, lookForReturns);
    return c.json(await state(s.db));
  });

  // Sent back or kept, so there's nothing left to remind of. Undo brings it back.
  app.patch("/api/returns/:id", async (c) => {
    const { isDone, isSentBack } = (await c.req.json().catch(() => ({}))) as {
      isDone?: boolean;
      isSentBack?: boolean;
    };
    const item = (await allReturns(s.db)).find(({ id }) => id === c.req.param("id"));
    if (!item) return c.json({ error: "That isn't on the list any more." }, 404);
    const timezone = (await getSetting<SavedWatch>(s.db, SETTING.returns))?.timezone ?? "UTC";
    const sentBackOn = isSentBack ? todayIn(timezone) : undefined;
    await keepReturn(s.db, { ...item, isDone: isDone !== false, sentBackOn });
    return c.json(await state(s.db));
  });
};
