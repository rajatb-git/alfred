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
  /** Set in Settings, Models; wins over OLLAMA_NUM_CTX. */
  ollamaNumCtx: "models.numCtx",
  googleDefaultAccount: "google.defaultAccount",
  homeAssistant: "home.assistant",
  proxmox: "proxmox",
  /** Whether shipping emails are read, and how the last look went. */
  packages: "packages",
  /** Whether billing emails are read, and how the last look went. */
  bills: "bills",
  icloud: "icloud",
  checkup: "checkup",
  spendingAlerts: "spending.alerts",
  returns: "returns",
  tax: "tax",
  replies: "replies",
  brief: "brief",
  leave: "leave",
  habits: "home.habits",
  money: "money",
  birthdays: "birthdays",
  plaid: "plaid",
  spendingBudgets: "spending.budgets",
  spendingMerchants: "spending.merchants",
  spendingTimezone: "spending.timezone",
  spendingTold: "spending.told",
  /** Whether booking emails are read for trips, and how the last look went. */
  trips: "trips",
  /** The FlightAware and Google Maps keys, sealed. */
  flightStatus: "trips.flight-status",
  googleMaps: "trips.google-maps",
  /** The TMDB key, sealed, and how the owner watches films and series. */
  shows: "shows",
  /** The keys that sign Web Push messages; the private one sealed. */
  pushKeys: "push.keys",
  /** The MQTT broker, the sources Alfred listens to and their rules. */
  notifications: "notifications",
  /** The hashed key Home Assistant's Alfred integration signs in with. */
  voiceKey: "voice.key",
  phoneKey: "phone.key",
  /** The newest version of the phone app, and whether the owner was told of it. */
  phoneApp: "phone.app",
} as const;
