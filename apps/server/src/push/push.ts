import { generateVAPIDKeys, sendNotification, WebPushError } from "web-push";
import { seal, unseal } from "../crypto/secret-box";
import { all, type Db, run } from "../db/client";
import { services } from "../services";
import { getSetting, SETTING, setSetting } from "../settings/store";

/** What a notification says, and the page a tap on it opens. */
/** `image` is one of Alfred's own addresses; the service worker fetches it signed in. */
export type PushMessage = {
  title: string;
  body: string;
  url: string;
  tag?: string;
  image?: string;
};

export type PushSubscriptionInput = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

type SubscriptionRow = { endpoint: string; p256dh: string; auth: string };
type Send = typeof sendNotification;

let send: Send = sendNotification;

/** Lets tests stand in for the push services. */
export function setPushSend(next: Send | null): void {
  send = next ?? sendNotification;
}

/** The key pair that signs pushes, made the first time it's needed and kept. */
export async function pushKeys(db: Db): Promise<{ publicKey: string; privateKey: string }> {
  const saved = await getSetting<{ publicKey: string; privateKey: string }>(db, SETTING.pushKeys);
  if (saved) return { publicKey: saved.publicKey, privateKey: unseal(saved.privateKey) };
  const keys = generateVAPIDKeys();
  await setSetting(db, SETTING.pushKeys, {
    publicKey: keys.publicKey,
    privateKey: seal(keys.privateKey),
  });
  return keys;
}

export async function addSubscription(
  db: Db,
  subscription: PushSubscriptionInput,
  device: string,
): Promise<void> {
  await run(
    db,
    `INSERT INTO push_subscriptions (endpoint, p256dh, auth, device, created_at)
       VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`,
    [
      subscription.endpoint,
      subscription.keys.p256dh,
      subscription.keys.auth,
      device,
      new Date().toISOString(),
    ],
  );
}

export async function removeSubscription(db: Db, endpoint: string): Promise<void> {
  await run(db, "DELETE FROM push_subscriptions WHERE endpoint = ?", [endpoint]);
}

export async function countSubscriptions(db: Db): Promise<number> {
  const rows = await all<{ n: number }>(db, "SELECT count(*) AS n FROM push_subscriptions");
  return Number(rows[0]?.n ?? 0);
}

/**
 * Sends a notification to every device that asked for them. A device whose subscription has
 * gone (the app was removed, or notifications turned off) is forgotten.
 */
export async function sendPush(
  db: Db,
  message: PushMessage,
): Promise<{ sent: number; error?: string }> {
  const rows = await all<SubscriptionRow>(
    db,
    "SELECT endpoint, p256dh, auth FROM push_subscriptions",
  );
  if (!rows.length) return { sent: 0, error: "No device has turned on notifications." };
  const { publicKey, privateKey } = await pushKeys(db);
  // The push services want a way to reach whoever runs the sender.
  const publicUrl = services().config.publicUrl;
  const subject = publicUrl.startsWith("https://") ? publicUrl : "mailto:alfred@example.com";
  let sent = 0;
  let error: string | undefined;
  for (const row of rows) {
    try {
      await send(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        JSON.stringify(message),
        { vapidDetails: { subject, publicKey, privateKey }, TTL: 60 * 60 * 12, urgency: "high" },
      );
      sent += 1;
    } catch (e) {
      if (e instanceof WebPushError && (e.statusCode === 404 || e.statusCode === 410)) {
        await removeSubscription(db, row.endpoint);
      } else {
        error = e instanceof Error ? e.message : String(e);
      }
    }
  }
  return sent ? { sent } : { sent, error: error ?? "No device has turned on notifications." };
}
