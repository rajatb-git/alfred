import { type HonoBindings, type HonoVariables, MastraServer } from "@mastra/hono";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import pkg from "../package.json" with { type: "json" };
import { requireSession } from "./auth/middleware";
import { authRoutes } from "./auth/routes";
import { repliesRunning } from "./chat/route";
import type { Services } from "./services";
import { serveWeb } from "./static";
import { voiceRoutes } from "./voice/routes";

export type AppEnv = { Bindings: HonoBindings; Variables: HonoVariables };

/** The build puts these in; see tsup.config.ts. */
export const VERSION: string = process.env.ALFRED_VERSION ?? pkg.version;

export type ProtectedRoutes = (app: Hono<AppEnv>, s: Services) => void;

/**
 * Builds the HTTP app: public routes first, then the session guard, then everything else
 * (Alfred's API, Mastra's built-in routes under /mastra, the web app).
 */
export async function createApp(
  s: Services,
  routes: ProtectedRoutes[] = [],
): Promise<Hono<AppEnv>> {
  const app = new Hono<AppEnv>();

  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    console.error(`[alfred] ${c.req.method} ${c.req.path} failed:`, error);
    return c.json({ error: error instanceof Error ? error.message : "Something went wrong" }, 500);
  });

  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: undefined,
      crossOriginEmbedderPolicy: false,
      // Browsers only honour this on https or localhost and log an error elsewhere, as on a LAN.
      crossOriginOpenerPolicy: s.config.publicUrl.startsWith("https:") ? "same-origin" : false,
      crossOriginResourcePolicy: "same-origin",
      referrerPolicy: "strict-origin-when-cross-origin",
    }),
  );

  app.get("/api/health", (c) => c.json({ ok: true, version: VERSION, writing: repliesRunning() }));
  app.route("/api/auth", authRoutes(s));
  // Home Assistant's voice integration signs in with its own key.
  app.route("/api/voice", voiceRoutes(s));

  const guard = requireSession(s);
  app.use("/api/*", guard);
  app.use("/mastra/*", guard);
  app.use("/auth/*", guard);

  for (const register of routes) register(app, s);

  const mastraServer = new MastraServer({ app, mastra: s.mastra, prefix: "/mastra" });
  await mastraServer.init();

  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));
  serveWeb(app, s.config.webDist);
  return app;
}
