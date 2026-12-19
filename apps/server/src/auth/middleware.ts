import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import type { Services } from "../services";
import { SESSION_COOKIE, validateSession } from "./sessions";

/** Rejects requests without a valid session: 401 JSON for API calls, a redirect for page loads. */
export function requireSession(s: Services): MiddlewareHandler {
  return async (c, next) => {
    const ok = await validateSession(s.db, getCookie(c, SESSION_COOKIE));
    if (ok) return next();
    if (c.req.method === "GET" && c.req.path.startsWith("/auth/")) {
      return c.redirect("/?login=required");
    }
    return c.json({ error: "Not logged in" }, 401);
  };
}
