import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** A random, URL-safe id such as `thr_4kZ8...`. */
export function newId(prefix?: string, length = 20): string {
  const bytes = randomBytes(length);
  let id = "";
  for (const byte of bytes) id += ALPHABET[byte % ALPHABET.length];
  return prefix ? `${prefix}_${id}` : id;
}

export const nowIso = () => new Date().toISOString();

/** An unguessable token for links and state values: `bytes` random bytes, base64url. */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
