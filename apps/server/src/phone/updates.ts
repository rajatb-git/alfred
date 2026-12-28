import type { Db } from "../db/client";
import { sendPush } from "../push/push";
import { getSetting, SETTING, setSetting } from "../settings/store";

/** What's known of the published phone app. Its build is the number after the dot: 18 is version 1.18. */
type PhoneApp = {
  checkedAt: string;
  newest?: number;
  /** The build the owner has been told of. */
  told?: number;
};

const NEWEST = "https://api.github.com/repos/rajatb-git/alfred/releases/latest";
const CHECK_EVERY_MS = 60 * 60_000;
const ASK_EVERY_MS = 6 * 60 * 60_000;

/** The version that's ready, when the connected phone has an older one. */
export async function newPhoneApp(db: Db): Promise<string | null> {
  const phone = await getSetting<{ build?: number }>(db, SETTING.phoneKey);
  const app = await getSetting<PhoneApp>(db, SETTING.phoneApp);
  return phone?.build && app?.newest && app.newest > phone.build ? `1.${app.newest}` : null;
}

/** Asks GitHub for the newest version while a phone is connected, and tells the owner of it once. */
export async function lookForPhoneApp(db: Db): Promise<void> {
  const phone = await getSetting<{ build?: number }>(db, SETTING.phoneKey);
  if (!phone?.build) return;
  const app = await getSetting<PhoneApp>(db, SETTING.phoneApp);
  if (app && Date.now() - Date.parse(app.checkedAt) < ASK_EVERY_MS) return;
  const checkedAt = new Date().toISOString();
  // Before asking, so that restarts and errors don't make him ask more often.
  await setSetting(db, SETTING.phoneApp, { ...app, checkedAt });
  const response = await fetch(NEWEST, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!response?.ok) return;
  const release = (await response.json()) as { tag_name?: string };
  const newest = Number(/^android-(\d+)$/.exec(release.tag_name ?? "")?.[1]);
  if (!newest) return;
  let told = app?.told;
  if (newest > phone.build && told !== newest) {
    const { sent } = await sendPush(db, {
      title: `Version 1.${newest} of the phone app is ready`,
      body: `You have 1.${phone.build}. Open “Alfred on your phone” in Connections and press Get the app.`,
      url: "/settings/connections",
      tag: "phone-app",
    });
    // When it reached no device, it's tried again at the next look.
    if (sent) told = newest;
  }
  await setSetting(db, SETTING.phoneApp, { checkedAt, newest, told });
}

export function startPhoneUpdates(db: Db): void {
  const check = () =>
    void lookForPhoneApp(db).catch((error) =>
      console.error("[alfred] couldn't look for a new phone app:", error),
    );
  setInterval(check, CHECK_EVERY_MS).unref();
  check();
}
