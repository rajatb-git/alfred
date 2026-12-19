import { createHash, randomBytes } from "node:crypto";
import { type Db, one, run } from "../db/client";

export const SESSION_COOKIE = "alfred_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const digest = (token: string) => createHash("sha256").update(token).digest("base64url");

/** Creates a session and returns the token for the cookie. Only its hash is stored. */
export async function createSession(db: Db, userAgent?: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  await run(
    db,
    "INSERT INTO sessions (id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?)",
    [digest(token), now, now + SESSION_TTL_MS, userAgent?.slice(0, 300) ?? null],
  );
  return token;
}

export async function validateSession(db: Db, token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const row = await one<{ expires_at: number }>(
    db,
    "SELECT expires_at FROM sessions WHERE id = ?",
    [digest(token)],
  );
  if (!row) return false;
  if (Number(row.expires_at) < Date.now()) {
    await run(db, "DELETE FROM sessions WHERE id = ?", [digest(token)]);
    return false;
  }
  return true;
}

export async function deleteSession(db: Db, token: string | undefined): Promise<void> {
  if (!token) return;
  await run(db, "DELETE FROM sessions WHERE id = ?", [digest(token)]);
}

export async function deleteAllSessions(db: Db): Promise<void> {
  await run(db, "DELETE FROM sessions");
}
