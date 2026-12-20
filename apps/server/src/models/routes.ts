import type { ModelSpeed, ModelsResponse } from "@alfred/shared";
import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import { all, type Db } from "../db/client";
import { SETTING, setSetting } from "../settings/store";
import { fetchLoaded } from "./ollama";
import { clearModelCache, hasModelOverride, listModels, resolveDefaultModelId } from "./registry";

const median = (values: number[]) =>
  values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/**
 * How quick each model has been over its last replies, counted the way a reply's own footer counts
 * it: writing speed from the first word to the last, and the wait for that first word.
 */
export async function modelSpeeds(db: Db): Promise<Record<string, ModelSpeed>> {
  const rows = await all<{
    model: string;
    duration: number;
    first: number | null;
    output: number | null;
  }>(
    db,
    `SELECT json_extract(content, '$.metadata.modelId') AS model,
            json_extract(content, '$.metadata.durationMs') AS duration,
            json_extract(content, '$.metadata.firstTokenMs') AS first,
            json_extract(content, '$.metadata.usage.outputTokens') AS output
       FROM messages
      WHERE json_extract(content, '$.metadata.durationMs') IS NOT NULL
      ORDER BY created_at DESC
      LIMIT 500`,
  );
  const byModel = new Map<string, { speeds: number[]; firsts: number[] }>();
  for (const row of rows) {
    const writingMs = row.duration - (row.first ?? 0);
    if (!row.model || !row.output || writingMs <= 0) continue;
    const entry = byModel.get(row.model) ?? { speeds: [], firsts: [] };
    entry.speeds.push(row.output / (writingMs / 1000));
    if (row.first != null) entry.firsts.push(row.first);
    byModel.set(row.model, entry);
  }
  const speeds: Record<string, ModelSpeed> = {};
  for (const [model, { speeds: list, firsts }] of byModel) {
    speeds[model] = {
      tokensPerSecond: Math.round(median(list)),
      firstWordMs: Math.round(median(firsts)),
      replies: list.length,
    };
  }
  return speeds;
}

export const modelRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/models", async (c) => {
    const list = await listModels({ fresh: c.req.query("fresh") === "1" });
    const body: ModelsResponse = {
      ...list,
      ollamaUrl: s.config.ollamaUrl,
      numCtx: s.config.ollamaNumCtx,
      defaultModelId: await resolveDefaultModelId(),
      speeds: await modelSpeeds(s.db),
    };
    return c.json(body);
  });

  // Which models are in memory, so a slow start can say whether one is loading. Null when Ollama
  // can't say, as when it's unreachable or a stand-in model answers.
  app.get("/api/models/loaded", async (c) => {
    if (hasModelOverride()) return c.json({ loaded: null });
    const loaded = await fetchLoaded(s.config.ollamaUrl).catch(() => null);
    return c.json({ loaded });
  });

  app.put("/api/settings/default-model", async (c) => {
    const body = z.object({ modelId: z.string().min(1) }).safeParse(await c.req.json());
    if (!body.success) return c.json({ error: "modelId is required" }, 400);
    await setSetting(s.db, SETTING.defaultModel, body.data.modelId);
    clearModelCache();
    return c.json({ ok: true });
  });

  // How much of a chat the model holds at once. Takes effect from the next reply and is kept.
  app.put("/api/settings/context-size", async (c) => {
    const body = z
      .object({ numCtx: z.number().int().min(2048).max(262_144) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Use a size from 2,048 to 262,144 tokens." }, 400);
    await setSetting(s.db, SETTING.ollamaNumCtx, body.data.numCtx);
    s.config.ollamaNumCtx = body.data.numCtx;
    return c.json({ numCtx: body.data.numCtx });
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
