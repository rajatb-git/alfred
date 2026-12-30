import { SHOW_RATINGS, SHOW_STATUSES, type ShowsState } from "@alfred/shared";
import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import { seal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { todayIn } from "../manuals/upkeep";
import { safeFetch } from "../web/http";
import { webOverride } from "../web/override";
import { changeShowSettings, showSettings } from "./settings";
import { changeShow, findShow, listShows, removeShow, upNext } from "./store";
import { suggestShows } from "./suggest";
import { ask, listServices, searchShows } from "./tmdb";

const addSchema = z.object({
  kind: z.enum(["film", "series"]),
  tmdbId: z.number().int(),
  status: z.enum(SHOW_STATUSES),
});
const changeSchema = z.object({
  status: z.enum(SHOW_STATUSES).optional(),
  rating: z.enum(SHOW_RATINGS).optional(),
  seen: z.object({ season: z.number().int(), episode: z.number().int().optional() }).optional(),
  /** They saw the episode that's next. */
  sawNext: z.literal(true).optional(),
});
const settingsSchema = z.object({
  notify: z.boolean().optional(),
  services: z.array(z.string().max(80)).max(60).optional(),
  dismiss: z.string().max(40).optional(),
});

async function state(db: Db): Promise<ShowsState> {
  const { key, notify, services, timezone, error } = await showSettings(db);
  const shows = await listShows(db, todayIn(timezone));
  return { connected: Boolean(key), notify, services, shows, error };
}

export const showRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/shows", async (c) => {
    const timezone = safeTimezone(c.req.query("timezone") ?? "");
    const region = /^[A-Z]{2}$/.exec(c.req.query("region") ?? "")?.[0];
    const saved = await showSettings(s.db);
    if (
      c.req.query("timezone") &&
      (timezone !== saved.timezone || (region && region !== saved.region))
    ) {
      await changeShowSettings(s.db, { timezone, region: region ?? saved.region });
    }
    return c.json(await state(s.db));
  });

  // Posters come through Alfred, so the browser never tells TMDB what the owner watches.
  app.get("/api/shows/poster/:file", async (c) => {
    const file = c.req.param("file");
    if (!/^[\w-]+\.(jpg|png)$/.test(file)) return c.body(null, 404);
    const picture = await (webOverride().fetch ?? safeFetch)(
      `https://image.tmdb.org/t/p/w342/${file}`,
      {
        timeoutMs: 12_000,
      },
    ).catch(() => undefined);
    if (!picture?.contentType?.startsWith("image/") || picture.status !== 200)
      return c.body(null, 404);
    return c.body(new Uint8Array(picture.body), 200, {
      "content-type": picture.contentType,
      "cache-control": "private, max-age=2592000",
      "x-content-type-options": "nosniff",
    });
  });

  app.get("/api/shows/search", async (c) => {
    const query = (c.req.query("q") ?? "").trim();
    if (!query) return c.json([]);
    try {
      return c.json(await searchShows(s.db, query));
    } catch (error) {
      return c.json({ error: (error as Error).message }, 400);
    }
  });

  app.get("/api/shows/suggestions", async (c) => {
    try {
      return c.json(await suggestShows(s.db, c.req.query("skip")?.split(",")));
    } catch (error) {
      return c.json({ error: (error as Error).message }, 400);
    }
  });

  app.get("/api/shows/services", async (c) => {
    try {
      return c.json(await listServices(s.db));
    } catch (error) {
      return c.json({ error: (error as Error).message }, 400);
    }
  });

  app.put("/api/shows/settings", async (c) => {
    const parsed = settingsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid settings" }, 400);
    const { dismiss, ...change } = parsed.data;
    const { dismissed } = await showSettings(s.db);
    await changeShowSettings(s.db, {
      ...change,
      ...(dismiss ? { dismissed: [...new Set([...dismissed, dismiss])] } : {}),
    });
    return c.json(await state(s.db));
  });

  // The key for TMDB, which is where all of it is looked up.
  app.get("/api/shows/key", async (c) =>
    c.json({ connected: Boolean((await showSettings(s.db)).key) }),
  );

  app.put("/api/shows/key", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { key?: unknown } | null;
    const key = String(body?.key ?? "").trim();
    if (!key) return c.json({ error: "Paste your TMDB key." }, 400);
    try {
      await ask(s.db, "/authentication", {}, 0, key);
    } catch (error) {
      return c.json({ error: (error as Error).message }, 400);
    }
    await changeShowSettings(s.db, { key: seal(key), error: undefined });
    return c.json({ connected: true });
  });

  app.delete("/api/shows/key", async (c) => {
    await changeShowSettings(s.db, { key: undefined });
    return c.json({ connected: false });
  });

  app.post("/api/shows", async (c) => {
    const parsed = addSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Say what to add." }, 400);
    const { status, ...found } = parsed.data;
    const { timezone, services } = await showSettings(s.db);
    try {
      const added = await changeShow(
        s.db,
        { ...found, title: "" },
        { status },
        todayIn(timezone),
        services,
      );
      if ("problem" in added) return c.json({ error: added.problem }, 400);
      return c.json(await state(s.db), 201);
    } catch (error) {
      return c.json({ error: (error as Error).message }, 400);
    }
  });

  app.patch("/api/shows/:id", async (c) => {
    const parsed = changeSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Say what to change." }, 400);
    const known = await findShow(s.db, c.req.param("id"));
    if (!known) return c.json({ error: "That isn't on the list any more." }, 404);
    const { sawNext, ...change } = parsed.data;
    const { timezone, services } = await showSettings(s.db);
    const seen = sawNext ? upNext(known.show) : change.seen;
    const changed = await changeShow(
      s.db,
      known.show,
      { ...change, seen, ...(sawNext ? { status: "watching" as const } : {}) },
      todayIn(timezone),
      services,
    );
    if ("problem" in changed) return c.json({ error: changed.problem }, 400);
    return c.json(await state(s.db));
  });

  app.delete("/api/shows/:id", async (c) => {
    await removeShow(s.db, c.req.param("id"));
    return c.json(await state(s.db));
  });
};
