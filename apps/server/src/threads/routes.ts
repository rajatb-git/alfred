import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import { stopReply } from "../chat/route";
import { resolveDefaultModelId } from "../models/registry";
import { exportThread } from "./export";
import {
  createThread,
  deleteThread,
  getThread,
  listMessages,
  listThreads,
  searchThreads,
  updateThread,
  upsertMessage,
} from "./store";
import { fallbackTitle, generateTitle } from "./title";

const patchBody = z.object({
  title: z.string().max(200).nullable().optional(),
  status: z.enum(["regular", "archived"]).optional(),
});

const messageBody = z.object({
  id: z.string().min(1).max(200),
  parent_id: z.string().max(200).nullable(),
  format: z.string().min(1).max(50),
  content: z.unknown(),
});

const titleBody = z.object({
  messages: z.array(z.any()).default([]),
  modelId: z.string().optional(),
});

export const threadRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/threads", async (c) => c.json(await listThreads(s.db)));

  app.get("/api/threads/search", async (c) =>
    c.json(await searchThreads(s.db, c.req.query("q") ?? "")),
  );

  app.post("/api/threads", async (c) => {
    const body = z
      .object({ id: z.string().min(1).max(200).optional(), title: z.string().max(200).optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    const thread = await createThread(s.db, body.success ? body.data : {});
    return c.json(thread, 201);
  });

  app.get("/api/threads/:id", async (c) => {
    const thread = await getThread(s.db, c.req.param("id"));
    return thread ? c.json(thread) : c.json({ error: "No such chat" }, 404);
  });

  app.patch("/api/threads/:id", async (c) => {
    const body = patchBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Invalid update" }, 400);
    const thread = await updateThread(s.db, c.req.param("id"), body.data);
    return thread ? c.json(thread) : c.json({ error: "No such chat" }, 404);
  });

  app.delete("/api/threads/:id", async (c) => {
    const id = c.req.param("id");
    // One that's still being answered would be made again when that's saved.
    await stopReply(id);
    const deleted = await deleteThread(s.db, s.config.dataDir, id);
    return deleted ? c.body(null, 204) : c.json({ error: "No such chat" }, 404);
  });

  app.get("/api/threads/:id/messages", async (c) => {
    const id = c.req.param("id");
    if (!(await getThread(s.db, id))) return c.json({ error: "No such chat" }, 404);
    return c.json(await listMessages(s.db, id));
  });

  app.get("/api/threads/:id/export", async (c) => {
    const thread = await getThread(s.db, c.req.param("id"));
    if (!thread) return c.json({ error: "No such chat" }, 404);
    const text = await exportThread(s, thread, safeTimezone(c.req.query("timezone")));
    const name = (thread.title ?? "chat").replace(/[^A-Za-z0-9]+/g, "-").toLowerCase();
    return c.body(text, 200, {
      "content-type": "text/markdown; charset=utf-8",
      "content-disposition": `attachment; filename="alfred-${name}.md"`,
    });
  });

  app.post("/api/threads/:id/messages", async (c) => {
    const id = c.req.param("id");
    const body = messageBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Invalid message" }, 400);
    if (!(await getThread(s.db, id))) await createThread(s.db, { id });
    await upsertMessage(s.db, id, body.data);
    return c.body(null, 204);
  });

  app.post("/api/threads/:id/title", async (c) => {
    const id = c.req.param("id");
    const body = titleBody.parse(await c.req.json().catch(() => ({})));
    const messages = body.messages.length
      ? body.messages
      : (await listMessages(s.db, id)).map((record) => record.content as never);
    const modelId = body.modelId || (await resolveDefaultModelId());
    const taken = (await listThreads(s.db))
      .filter((thread) => thread.id !== id && thread.title)
      .map((thread) => thread.title as string);
    const title = modelId ? await generateTitle(messages, modelId, taken) : fallbackTitle(messages);
    if (await getThread(s.db, id)) await updateThread(s.db, id, { title });
    return c.json({ title });
  });
};
