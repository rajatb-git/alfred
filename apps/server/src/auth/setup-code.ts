import { randomInt, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Services } from "../services";
import { getPasswordHash } from "./password-store";

/** No 0/O or 1/I/L, so the code reads cleanly off a terminal. */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export const setupCodePath = (dataDir: string) => path.join(dataDir, "setup-code");

const normalise = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

function newCode(): string {
  const chars = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]);
  return [0, 4, 8].map((i) => chars.slice(i, i + 4).join("")).join("-");
}

const cache = new Map<string, Promise<string | null>>();

/**
 * The code first-time setup asks for, so that only someone who can see Alfred's log or its
 * data folder can choose the password. None once a password is set. It's kept in the data
 * folder, readable only by Alfred's user, so it survives restarts until setup is done.
 */
export function currentSetupCode(s: Pick<Services, "config" | "db">): Promise<string | null> {
  const known = cache.get(s.config.dataDir);
  if (known) return known;
  const pending = (async () => {
    if (await getPasswordHash(s)) return null;
    if (s.config.setupCode) return s.config.setupCode;
    const file = setupCodePath(s.config.dataDir);
    const saved = await fs.readFile(file, "utf8").catch(() => "");
    if (saved.trim()) return saved.trim();
    const code = newCode();
    await fs.mkdir(s.config.dataDir, { recursive: true });
    await fs.writeFile(file, `${code}\n`, { mode: 0o600 });
    return code;
  })();
  cache.set(s.config.dataDir, pending);
  return pending;
}

export async function setupCodeMatches(
  s: Pick<Services, "config" | "db">,
  given: string | undefined,
) {
  const expected = await currentSetupCode(s);
  if (!expected || !given) return false;
  const a = Buffer.from(normalise(expected));
  const b = Buffer.from(normalise(given));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Setup is done: the code goes, and isn't asked for again. */
export async function finishSetup(s: Pick<Services, "config">): Promise<void> {
  cache.set(s.config.dataDir, Promise.resolve(null));
  await fs.rm(setupCodePath(s.config.dataDir), { force: true });
}
