import { randomUUID } from "node:crypto";
import type {
  NotificationLogEntry,
  NotificationSettingsRecord,
  NotificationSource,
} from "@alfred/shared";
import { seal } from "../crypto/secret-box";
import { all, type Db, run } from "../db/client";
import { getSetting, SETTING, setSetting } from "../settings/store";

/** The settings as kept: the broker password sealed, and never sent to the browser. */
export type SavedNotifications = Omit<NotificationSettingsRecord, "hasPassword"> & {
  password?: string;
};

const LOG_KEEPS = 500;

export function getNotifications(db: Db): Promise<SavedNotifications | undefined> {
  return getSetting<SavedNotifications>(db, SETTING.notifications);
}

/** Saves the settings. A blank password keeps the saved one; a source without an id gets one. */
export async function saveNotifications(
  db: Db,
  input: Omit<SavedNotifications, "sources"> & {
    sources: (Omit<NotificationSource, "id"> & { id?: string })[];
  },
): Promise<SavedNotifications> {
  const current = await getNotifications(db);
  const password = input.password ? seal(input.password) : current?.password;
  const saved: SavedNotifications = {
    brokerUrl: input.brokerUrl,
    username: input.username,
    ...(password ? { password } : {}),
    sources: input.sources.map((source) => ({ ...source, id: source.id || randomUUID() })),
    phone: input.phone,
    timezone: input.timezone,
  };
  await setSetting(db, SETTING.notifications, saved);
  return saved;
}

export function notificationsRecord(saved: SavedNotifications): NotificationSettingsRecord {
  const { password, ...rest } = saved;
  return { ...rest, hasPassword: Boolean(password) };
}

type LogRow = {
  id: string;
  source_name: string;
  topic: string;
  received_at: string;
  title: string;
  message: string;
  action: NotificationLogEntry["action"];
  sent_title: string | null;
  sent_message: string | null;
  delivered: string | null;
  reason: string;
};

/** Writes a log row, and lets the oldest go past the newest 500. */
export async function addLogEntry(
  db: Db,
  entry: Omit<NotificationLogEntry, "id">,
): Promise<NotificationLogEntry> {
  const id = randomUUID();
  await run(
    db,
    `INSERT INTO notification_log
       (id, source_name, topic, received_at, title, message, action, sent_title, sent_message, delivered, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      entry.sourceName,
      entry.topic,
      entry.receivedAt,
      entry.title,
      entry.message,
      entry.action,
      entry.sentTitle ?? null,
      entry.sentMessage ?? null,
      entry.delivered ?? null,
      entry.reason,
    ],
  );
  await run(
    db,
    `DELETE FROM notification_log WHERE rowid NOT IN
       (SELECT rowid FROM notification_log ORDER BY rowid DESC LIMIT ${LOG_KEEPS})`,
  );
  return { id, ...entry };
}

/** The newest entries first. */
export async function listLog(db: Db, limit = 100): Promise<NotificationLogEntry[]> {
  const rows = await all<LogRow>(db, "SELECT * FROM notification_log ORDER BY rowid DESC LIMIT ?", [
    limit,
  ]);
  return rows.map((row) => ({
    id: row.id,
    sourceName: row.source_name,
    topic: row.topic,
    receivedAt: row.received_at,
    title: row.title,
    message: row.message,
    action: row.action,
    ...(row.sent_title != null ? { sentTitle: row.sent_title } : {}),
    ...(row.sent_message != null ? { sentMessage: row.sent_message } : {}),
    ...(row.delivered != null ? { delivered: row.delivered } : {}),
    reason: row.reason,
  }));
}
