import type { ModelsResponse } from "@alfred/shared";
import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import { SETTING, setSetting } from "../settings/store";
import { clearModelCache, listModels, resolveDefaultModelId } from "./registry";

export const modelRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/models", async (c) => {
    const list = await listModels({ fresh: c.req.query("fresh") === "1" });
    const body: ModelsResponse = {
      ...list,
      ollamaUrl: s.config.ollamaUrl,
      defaultModelId: await resolveDefaultModelId(),
    };
    return c.json(body);
  });

  app.put("/api/settings/default-model", async (c) => {
    const body = z.object({ modelId: z.string().min(1) }).safeParse(await c.req.json());
    if (!body.success) return c.json({ error: "modelId is required" }, 400);
    await setSetting(s.db, SETTING.defaultModel, body.data.modelId);
    clearModelCache();
    return c.json({ ok: true });
  });
};
