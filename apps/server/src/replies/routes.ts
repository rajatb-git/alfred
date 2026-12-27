import type { RepliesState } from "@alfred/shared";
import type { ProtectedRoutes } from "../app";
import type { Db } from "../db/client";
import { runLook, type SavedWatch, switchLook, watchState } from "../google/gmail/watch";
import { getSetting, SETTING } from "../settings/store";
import { dismissReply, listWaiting, lookForReplies } from "./check";

async function state(db: Db): Promise<RepliesState> {
  const timezone = (await getSetting<SavedWatch>(db, SETTING.replies))?.timezone ?? "UTC";
  return {
    ...(await watchState(db, SETTING.replies)),
    waiting: await listWaiting(db, timezone),
  };
}

export const replyRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/replies", async (c) => c.json(await state(s.db)));

  app.put("/api/replies", async (c) => {
    const body = await c.req.json().catch(() => null);
    const problem = await switchLook(s.db, SETTING.replies, lookForReplies, body);
    return problem ? c.json({ error: problem }, 400) : c.json(await state(s.db));
  });

  app.post("/api/replies/check", async (c) => {
    await runLook(s.db, SETTING.replies, lookForReplies);
    return c.json(await state(s.db));
  });

  app.delete("/api/replies/:id", async (c) => {
    if (!(await dismissReply(s.db, c.req.param("id")))) {
      return c.json({ error: "That isn't on the list any more." }, 404);
    }
    return c.json(await state(s.db));
  });
};
