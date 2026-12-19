import fs from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Env, Hono } from "hono";

const RESERVED = /^\/(api|mastra|auth)(\/|$)/;

/** Serves the built web app, falling back to index.html for client-side routes. */
export function serveWeb<E extends Env>(app: Hono<E>, webDist: string): boolean {
  const indexFile = path.join(webDist, "index.html");
  if (!fs.existsSync(indexFile)) return false;
  const root = path.relative(process.cwd(), webDist) || ".";

  app.use("*", async (c, next) => {
    if (RESERVED.test(c.req.path)) return next();
    return serveStatic({
      root,
      onFound: (filePath, ctx) => {
        // Hashed assets can be cached forever; HTML must be revalidated.
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          ctx.header("Cache-Control", "public, max-age=31536000, immutable");
        } else {
          ctx.header("Cache-Control", "no-cache");
        }
      },
    })(c, next);
  });

  app.get("*", (c, next) => {
    if (RESERVED.test(c.req.path)) return next();
    c.header("Cache-Control", "no-cache");
    return c.html(fs.readFileSync(indexFile, "utf8"));
  });
  return true;
}
