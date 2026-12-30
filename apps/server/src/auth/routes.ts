import type { AuthStatus } from "@alfred/shared";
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
import { currentSetupCode, finishSetup, setupCodeMatches, setupCodePath } from "./setup-code";

const passwordBody = z.object({ password: z.string().min(1).max(1024) });
const newPasswordBody = z.object({
  password: z.string().min(MIN_PASSWORD_LENGTH).max(1024),
});
const changePasswordBody = z.object({
  current: z.string().min(1).max(1024),
  next: z.string().min(MIN_PASSWORD_LENGTH).max(1024),
});

export const LOGIN_MAX_FAILURES = 5;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;

/**
 * Who is trying to sign in, for counting failures. X-Forwarded-For is only believed behind a
 * proxy the owner says they run; otherwise anyone could send a new one with each guess.
 */
function clientKey(c: Context, trustProxy: boolean): string {
  const forwarded = trustProxy
    ? c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim()
    : undefined;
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
    // Makes sure the code exists before saying where it is.
    if (!hash) await currentSetupCode(s);
    const status: AuthStatus = {
      authenticated,
      passwordSet: Boolean(hash),
      ...(!hash && !s.config.setupCode ? { setupCodeFile: setupCodePath(s.config.dataDir) } : {}),
    };
    return c.json(status);
  });

  app.post("/setup", async (c) => {
    if (await getPasswordHash(s)) return c.json({ error: "A password is already set" }, 409);
    const key = clientKey(c, s.config.trustProxy);
    const gate = limiter.check(key);
    if (!gate.allowed) {
      c.header("Retry-After", String(Math.ceil(gate.retryAfterMs / 1000)));
      return c.json({ error: "Too many attempts. Try again in a few minutes." }, 429);
    }
    const raw = (await c.req.json().catch(() => null)) as { setupCode?: unknown } | null;
    const code = typeof raw?.setupCode === "string" ? raw.setupCode : undefined;
    if (!(await setupCodeMatches(s, code))) {
      limiter.fail(key);
      return c.json(
        {
          error:
            "That setup code isn't right. Alfred printed it in its log when it started, and keeps it in the setup-code file in its data folder.",
        },
        403,
      );
    }
    const body = newPasswordBody.safeParse(raw);
    if (!body.success) {
      return c.json({ error: `Use at least ${MIN_PASSWORD_LENGTH} characters` }, 400);
    }
    limiter.reset(key);
    await setPassword(s, body.data.password);
    await finishSetup(s);
    await startSession(c);
    return c.json({ ok: true });
  });

  app.post("/login", async (c) => {
    const hash = await getPasswordHash(s);
    // Counted for each password, so a new one from `alfred set-password` works at once.
    const key = `${clientKey(c, s.config.trustProxy)} ${hash}`;
    const gate = limiter.check(key);
    if (!gate.allowed) {
      c.header("Retry-After", String(Math.ceil(gate.retryAfterMs / 1000)));
      return c.json({ error: "Too many attempts. Try again in a few minutes." }, 429);
    }
    const body = passwordBody.safeParse(await c.req.json().catch(() => null));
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
