import type { ProtectedRoutes } from "../app";
import { cachedFavicon, normaliseHost } from "./favicon";
import { searchStatus } from "./search";

export const webRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/web/status", (c) => c.json(searchStatus(s.config)));

  // Favicons come through Alfred, so the browser never tells a third party which sites were cited.
  // A site with no icon answers 204, not 404: the page shows its initial instead, and the browser
  // console isn't filled with failed loads.
  app.get("/api/favicon/:host", async (c) => {
    const host = normaliseHost(c.req.param("host"));
    if (!host) return c.body(null, 204, { "cache-control": "private, max-age=86400" });
    const png = await cachedFavicon(s.config.dataDir, host);
    if (!png) return c.body(null, 204, { "cache-control": "private, max-age=86400" });
    return c.body(new Uint8Array(png), 200, {
      "content-type": "image/png",
      "cache-control": "private, max-age=604800",
      "x-content-type-options": "nosniff",
    });
  });
};
