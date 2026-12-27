import type { MailWatch } from "@alfred/shared";
import { z } from "zod";
import { safeTimezone } from "../../agent/context";
import type { Db } from "../../db/client";
import { allMailClients } from "../../icloud/client";
import { getSetting, setSetting } from "../../settings/store";
import { googleErrorMessage } from "../client";

/** What's kept about something the email is read for. */
export type SavedWatch = MailWatch & {
  timezone: string;
  /** When it was switched on. Older emails fill the list but don't notify. */
  since: string;
};
type Look = (db: Db, watch: SavedWatch) => Promise<string[]>;

const CHECK_EVERY_MS = 30 * 60_000;
const FRESH_MS = 10 * 60_000;
const WAIT_MS = 45_000;
const switchSchema = z.object({ enabled: z.boolean(), timezone: z.string().max(80) });

const looking = new Map<string, Promise<void>>();

/**
 * Has `look` read the new emails, if the owner switched it on, and notes how it went. One look at
 * a time. `look` gives back what went wrong with some of the accounts.
 */
export function runLook(db: Db, key: string, look: Look): Promise<void> {
  let running = looking.get(key);
  if (!running) {
    running = (async () => {
      const watch = await getSetting<SavedWatch>(db, key);
      if (!watch?.enabled) return;
      let error: string | null = null;
      try {
        const problems = await look(db, watch);
        if (problems.length) error = [...new Set(problems)].join(" ");
      } catch (problem) {
        error = googleErrorMessage(problem);
      }
      // Read again, as the owner may have switched it off meanwhile.
      const latest = (await getSetting<SavedWatch>(db, key)) ?? watch;
      await setSetting(db, key, { ...latest, checkedAt: new Date().toISOString(), error });
    })().finally(() => looking.delete(key));
    looking.set(key, running);
  }
  return running;
}

export function startLooking(db: Db, key: string, look: Look): void {
  const check = () =>
    void runLook(db, key, look).catch((error) =>
      console.error(`[alfred] couldn't look through the email for ${key}:`, error),
    );
  setInterval(check, CHECK_EVERY_MS).unref();
  check();
}

/** Switches it on or off, from what Settings sent. Gives back what's wrong, if anything. */
export async function switchLook(
  db: Db,
  key: string,
  look: Look,
  body: unknown,
): Promise<string | undefined> {
  const parsed = switchSchema.safeParse(body);
  if (!parsed.success) return "Say whether it's on.";
  const { enabled, timezone } = parsed.data;
  if (enabled && !(await allMailClients()).length) {
    return "Connect a Google account or iCloud Mail first, so Alfred can read your mail.";
  }
  const watch: SavedWatch = {
    enabled,
    timezone: safeTimezone(timezone),
    since: new Date().toISOString(),
    checkedAt: null,
    error: null,
  };
  await setSetting(db, key, watch);
  // The first look reads weeks of emails, so it carries on after this answers.
  if (enabled) void runLook(db, key, look);
  return undefined;
}

export async function watchState(db: Db, key: string): Promise<MailWatch> {
  const { enabled, checkedAt, error } = (await getSetting<SavedWatch>(db, key)) ?? {};
  return { enabled: enabled ?? false, checkedAt: checkedAt ?? null, error: error ?? null };
}

/** Looks for new emails before a tool answers, for so long. Gives back what to say about it. */
export async function freshen(db: Db, key: string, look: Look): Promise<string | undefined> {
  const { checkedAt } = await watchState(db, key);
  if (!checkedAt || Date.parse(checkedAt) < Date.now() - FRESH_MS) {
    const isLate = await Promise.race([
      runLook(db, key, look).then(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(true), WAIT_MS)),
    ]);
    if (isLate) return "Alfred is still reading emails, so some may be missing.";
  }
  const { error } = await watchState(db, key);
  return error
    ? `The last look for new emails didn't work, so this may be old: ${error}`
    : undefined;
}
