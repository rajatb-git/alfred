import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SecretBoxError, seal, secretKey, unseal } from "./secret-box";

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "alfred-key-"));

describe("secret box", () => {
  it("round-trips text and never repeats a ciphertext", () => {
    const key = secretKey(tempDir());
    const a = seal("1//refresh-token-é", key);
    const b = seal("1//refresh-token-é", key);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(unseal(a, key)).toBe("1//refresh-token-é");
  });

  it("refuses tampered text and another key", () => {
    const key = secretKey(tempDir());
    const sealed = seal("secret", key);
    const parts = sealed.split(".");
    const flipped = Buffer.from(parts[3]!, "base64url");
    flipped[0]! ^= 1;
    parts[3] = flipped.toString("base64url");
    expect(() => unseal(parts.join("."), key)).toThrow(SecretBoxError);
    expect(() => unseal(sealed, secretKey(tempDir()))).toThrow(SecretBoxError);
    expect(() => unseal("plain", key)).toThrow(SecretBoxError);
  });

  it("creates the key once, readable only by its owner", () => {
    const dir = tempDir();
    const first = secretKey(dir);
    const file = path.join(dir, "secret.key");
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(Buffer.from(fs.readFileSync(file, "utf8"), "base64")).toEqual(first);
  });
});
