import { getConnInfo } from "@hono/node-server/conninfo";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import type { Services } from "../services";
import { MIN_PASSWORD_LENGTH, verifyPassword } from "./password";
import { getPasswordHash, setPassword } from "./password-store";
import { createFailureLimiter } from "./rate-limit";
import {
  createSession,
  deleteAllSessions,
  deleteSession,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  validateSession,
} from "./sessions";

const passwordBody = z.object({ password: z.string().min(1).max(1024) });
const newPasswordBody = z.object({
  password: z.string().min(MIN_PASSWORD_LENGTH).max(1024),
});
const changePasswordBody = z.object({
  current: z.string().min(1).max(1024),
  next: z.string().min(MIN_PASSWORD_LENGTH).max(1024),
});

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 5 * 60 * 1000;

function clientKey(c: Context): string {
  const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "unknown";
  }
}

export function authRoutes(s: Services) {
  const limiter = createFailureLimiter({ max: LOGIN_MAX_FAILURES, windowMs: LOGIN_WINDOW_MS });
  const app = new Hono();

  const startSession = async (c: Context) => {
    const token = await createSession(s.db, c.req.header("user-agent"));
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "Lax",
      secure: s.config.secureCookies,
      path: "/",
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });
  };

  app.get("/status", async (c) => {
    const [authenticated, hash] = await Promise.all([
      validateSession(s.db, getCookie(c, SESSION_COOKIE)),
      getPasswordHash(s),
    ]);
    return c.json({ authenticated, passwordSet: Boolean(hash) });
  });

  app.post("/setup", async (c) => {
    if (await getPasswordHash(s)) return c.json({ error: "A password is already set" }, 409);
    const body = newPasswordBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: `Use at least ${MIN_PASSWORD_LENGTH} characters` }, 400);
    }
    await setPassword(s, body.data.password);
    await startSession(c);
    return c.json({ ok: true });
  });

  app.post("/login", async (c) => {
    const key = clientKey(c);
    const gate = limiter.check(key);
    if (!gate.allowed) {
      c.header("Retry-After", String(Math.ceil(gate.retryAfterMs / 1000)));
      return c.json({ error: "Too many attempts. Try again in a few minutes." }, 429);
    }
    const body = passwordBody.safeParse(await c.req.json().catch(() => null));
    const hash = await getPasswordHash(s);
    if (!hash) return c.json({ error: "No password set yet" }, 409);
    if (!body.success || !(await verifyPassword(body.data.password, hash))) {
      limiter.fail(key);
      return c.json({ error: "Wrong password" }, 401);
    }
    limiter.reset(key);
    await startSession(c);
    return c.json({ ok: true });
  });

  app.post("/logout", async (c) => {
    await deleteSession(s.db, getCookie(c, SESSION_COOKIE));
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  app.post("/password", async (c) => {
    if (!(await validateSession(s.db, getCookie(c, SESSION_COOKIE)))) {
      return c.json({ error: "Not logged in" }, 401);
    }
    if (s.config.passwordHash) {
      return c.json({ error: "The password is set by ALFRED_PASSWORD_HASH; change it there" }, 409);
    }
    const body = changePasswordBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return c.json({ error: `Use at least ${MIN_PASSWORD_LENGTH} characters` }, 400);
    }
    const hash = await getPasswordHash(s);
    if (!hash || !(await verifyPassword(body.data.current, hash))) {
      return c.json({ error: "Current password is wrong" }, 401);
    }
    await setPassword(s, body.data.next);
    await deleteAllSessions(s.db);
    await startSession(c);
    return c.json({ ok: true });
  });

  return app;
}
