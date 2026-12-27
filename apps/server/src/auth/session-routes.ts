import type { AboutInfo } from "@alfred/shared";
import { deleteCookie, getCookie } from "hono/cookie";
import type { ProtectedRoutes } from "../app";
import { VERSION } from "../app";
import { searchStatus } from "../web/search";
import {
  deleteOtherSessions,
  deleteSessionByPublicId,
  listSessions,
  publicSessionId,
  SESSION_COOKIE,
} from "./sessions";

const STARTED_AT = new Date().toISOString();

/** The signed-in browsers, signing them out, and what the About page shows. */
export const sessionRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/sessions", async (c) =>
    c.json(await listSessions(s.db, getCookie(c, SESSION_COOKIE))),
  );

  app.delete("/api/sessions/:id", async (c) => {
    const id = c.req.param("id");
    if (!(await deleteSessionByPublicId(s.db, id))) {
      return c.json({ error: "That browser is already signed out" }, 404);
    }
    const token = getCookie(c, SESSION_COOKIE);
    if (token && publicSessionId(token) === id) deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.body(null, 204);
  });

  app.post("/api/sessions/sign-out-others", async (c) => {
    // The guard has checked there is a session, so the cookie is there.
    const signedOut = await deleteOtherSessions(s.db, getCookie(c, SESSION_COOKIE) ?? "");
    return c.json({ signedOut });
  });

  app.get("/api/about", (c) => {
    const about: AboutInfo = {
      version: VERSION,
      changes: JSON.parse(process.env.ALFRED_CHANGES ?? "[]"),
      node: process.version,
      deployedAt: process.env.ALFRED_DEPLOYED_AT,
      startedAt: STARTED_AT,
      dataDir: s.config.dataDir,
      publicUrl: s.config.publicUrl,
      ollamaUrl: s.config.ollamaUrl,
      search: searchStatus(s.config),
      passwordInSettingsFile: Boolean(s.config.passwordHash),
    };
    return c.json(about);
  });
};
