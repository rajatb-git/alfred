import { createHash, randomBytes } from "node:crypto";
import type { SignedInDevice } from "@alfred/shared";
import { all, type Db, one, run } from "../db/client";

export const SESSION_COOKIE = "alfred_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** How often a browser's last-seen time is written, so not every request writes. */
const SEEN_EVERY_MS = 5 * 60 * 1000;
const PUBLIC_ID_LENGTH = 16;

const digest = (token: string) => createHash("sha256").update(token).digest("base64url");

/** The id the app shows for a session: the start of its stored hash, never the token. */
export const publicSessionId = (token: string) => digest(token).slice(0, PUBLIC_ID_LENGTH);

/** Creates a session and returns the token for the cookie. Only its hash is stored. */
export async function createSession(db: Db, userAgent?: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  await run(
    db,
    "INSERT INTO sessions (id, created_at, expires_at, user_agent, last_seen_at) VALUES (?, ?, ?, ?, ?)",
    [digest(token), now, now + SESSION_TTL_MS, userAgent?.slice(0, 300) ?? null, now],
  );
  return token;
}

export async function validateSession(db: Db, token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const id = digest(token);
  const row = await one<{ expires_at: number; last_seen_at: number | null }>(
    db,
    "SELECT expires_at, last_seen_at FROM sessions WHERE id = ?",
    [id],
  );
  if (!row) return false;
  const now = Date.now();
  if (Number(row.expires_at) < now) {
    await run(db, "DELETE FROM sessions WHERE id = ?", [id]);
    return false;
  }
  if (row.last_seen_at === null || now - Number(row.last_seen_at) > SEEN_EVERY_MS) {
    await run(db, "UPDATE sessions SET last_seen_at = ? WHERE id = ?", [now, id]);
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

// Checked in order: Edge and Opera also say "Chrome", and Chrome also says "Safari".
const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/SamsungBrowser/, "Samsung Internet"],
  [/Firefox\/|FxiOS/, "Firefox"],
  [/Chrome\/|CriOS/, "Chrome"],
  [/Safari\//, "Safari"],
];

// Checked in order: iPhones and iPads also say "Mac OS X", and Android also says "Linux".
const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/Macintosh|Mac OS X/, "Mac"],
  [/Windows/, "Windows"],
  [/CrOS/, "ChromeOS"],
  [/Linux/, "Linux"],
];

/** Such as "Firefox on Mac", from a browser's user agent. */
export function describeDevice(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  const browser = BROWSERS.find(([pattern]) => pattern.test(ua))?.[1];
  const system = SYSTEMS.find(([pattern]) => pattern.test(ua))?.[1];

  if (browser && system) return `${browser} on ${system}`;
  if (browser) return browser;
  if (system) return `A browser on ${system}`;
  // Tools such as curl send only "name/version".
  if (/^[\w.-]+\/[\d.]+/.test(ua)) return "A script";
  return "Unknown browser";
}

type SessionRow = {
  id: string;
  created_at: number;
  last_seen_at: number | null;
  user_agent: string | null;
};

/** Every browser still signed in, the asking one first, then the most recently used. */
export async function listSessions(
  db: Db,
  currentToken: string | undefined,
): Promise<SignedInDevice[]> {
  await run(db, "DELETE FROM sessions WHERE expires_at < ?", [Date.now()]);
  const current = currentToken ? digest(currentToken) : undefined;
  const rows = await all<SessionRow>(
    db,
    "SELECT id, created_at, last_seen_at, user_agent FROM sessions ORDER BY COALESCE(last_seen_at, created_at) DESC",
  );
  const devices = rows.map(
    (row): SignedInDevice => ({
      id: row.id.slice(0, PUBLIC_ID_LENGTH),
      device: describeDevice(row.user_agent),
      signedInAt: new Date(Number(row.created_at)).toISOString(),
      lastSeenAt: new Date(Number(row.last_seen_at ?? row.created_at)).toISOString(),
      current: row.id === current,
    }),
  );
  return [...devices.filter((d) => d.current), ...devices.filter((d) => !d.current)];
}

/** Signs out the browser with this public id. */
export async function deleteSessionByPublicId(db: Db, publicId: string): Promise<boolean> {
  if (!/^[\w-]+$/.test(publicId) || publicId.length !== PUBLIC_ID_LENGTH) return false;
  return (
    (await run(db, "DELETE FROM sessions WHERE substr(id, 1, ?) = ?", [
      PUBLIC_ID_LENGTH,
      publicId,
    ])) > 0
  );
}

/** Signs out every browser but the asking one, and says how many that was. */
export async function deleteOtherSessions(db: Db, currentToken: string): Promise<number> {
  return run(db, "DELETE FROM sessions WHERE id != ?", [digest(currentToken)]);
}
