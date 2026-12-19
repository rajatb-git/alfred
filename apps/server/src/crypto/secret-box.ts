import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { services } from "../services";

const VERSION = "v1";
const KEY_FILE = "secret.key";

export class SecretBoxError extends Error {
  override name = "SecretBoxError";
}

const keys = new Map<string, Buffer>();

/** The 32-byte key in the data folder, created on first use and readable only by Alfred. */
export function secretKey(dataDir: string): Buffer {
  const cached = keys.get(dataDir);
  if (cached) return cached;
  const file = path.join(dataDir, KEY_FILE);
  fs.mkdirSync(dataDir, { recursive: true });
  try {
    fs.writeFileSync(file, randomBytes(32).toString("base64"), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const key = Buffer.from(fs.readFileSync(file, "utf8").trim(), "base64");
  if (key.length !== 32) throw new SecretBoxError(`${file} doesn't hold a 32-byte key.`);
  keys.set(dataDir, key);
  return key;
}

const b64 = (buf: Buffer) => buf.toString("base64url");

/** Encrypts text as `v1.<iv>.<tag>.<ciphertext>` with AES-256-GCM. */
export function seal(
  plaintext: string,
  key: Buffer = secretKey(services().config.dataDir),
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [VERSION, b64(iv), b64(cipher.getAuthTag()), b64(ct)].join(".");
}

/** Decrypts what `seal` made. Throws when it was tampered with or sealed with another key. */
export function unseal(sealed: string, key: Buffer = secretKey(services().config.dataDir)): string {
  const [version, iv, tag, ct] = sealed.split(".");
  if (version !== VERSION || !iv || !tag || ct === undefined) {
    throw new SecretBoxError("That secret isn't in a format Alfred knows.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(ct, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new SecretBoxError(
      "A stored secret couldn't be decrypted. Was the data folder's key changed?",
    );
  }
}
