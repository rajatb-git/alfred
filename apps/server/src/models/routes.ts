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

  // Where Ollama is, when it isn't on this machine. Takes effect at once and is kept.
  app.put("/api/settings/ollama-url", async (c) => {
    const body = z
      .object({ url: z.string().trim().min(1).max(500) })
      .safeParse(await c.req.json().catch(() => null));
    const problem = "Use Ollama's address, such as http://192.168.1.20:11434.";
    if (!body.success) return c.json({ error: problem }, 400);
    const typed = body.data.url;
    const hasScheme = typed.includes("://");
    let url: URL;
    try {
      // "192.168.1.20" or "ollama.lan:8080" means plain http.
      url = new URL(hasScheme ? typed : `http://${typed}`);
    } catch {
      return c.json({ error: problem }, 400);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:")
      return c.json({ error: problem }, 400);
    // With no scheme and no port, Ollama's own port.
    if (!hasScheme && !url.port) url.port = "11434";
    const ollamaUrl = `${url.origin}${url.pathname}`.replace(/\/+$/, "");
    await setSetting(s.db, SETTING.ollamaUrl, ollamaUrl);
    s.config.ollamaUrl = ollamaUrl;
    clearModelCache();
    return c.json({ ollamaUrl });
  });
};
