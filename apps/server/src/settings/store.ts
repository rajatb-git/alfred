import { type Db, one, run } from "../db/client";

export async function getSetting<T>(db: Db, key: string): Promise<T | undefined> {
  const row = await one<{ value: string }>(db, "SELECT value FROM settings WHERE key = ?", [key]);
  return row ? (JSON.parse(row.value) as T) : undefined;
}

export async function setSetting(db: Db, key: string, value: unknown): Promise<void> {
  await run(
    db,
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [key, JSON.stringify(value)],
  );
}

export async function deleteSetting(db: Db, key: string): Promise<void> {
  await run(db, "DELETE FROM settings WHERE key = ?", [key]);
}

export const SETTING = {
  passwordHash: "auth.passwordHash",
  defaultModel: "models.default",
  /** Set in Settings, Models; wins over OLLAMA_URL. */
  ollamaUrl: "models.ollamaUrl",
  googleDefaultAccount: "google.defaultAccount",
  homeAssistant: "home.assistant",
} as const;
