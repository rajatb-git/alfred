import type { DayNotice } from "@alfred/shared";
import { dayWords, inDays } from "../bills/store";
import type { Db } from "../db/client";
import { listAccounts } from "../google/accounts";
import { allGoogleClients, googleErrorMessage } from "../google/client";
import { contactsOf } from "../google/contacts/tools";
import { addDays, DAY_MS, isoDate, localParts } from "../lib/zoned-time";
import { sendPush } from "../push/push";
import { getSetting, SETTING, setSetting } from "../settings/store";

type SavedBirthdays = {
  enabled: boolean;
  timezone: string;
  /** The birthdays the owner has been told of. */
  told: string[];
  error: string | null;
};
export type Birthday = { name: string; on: string; says: string };

const CHECK_EVERY_MS = 60 * 60_000;
const NOTIFY_HOUR = 9;
/** Time to find a present. */
const AHEAD_DAYS = 7;
const CONTACTS_SCOPE = "contacts.readonly";

/** Birthdays in the next week, today's first. */
export async function birthdaysSoon(today: string): Promise<Birthday[]> {
  const found = new Map<string, Birthday>();
  for (const client of await allGoogleClients()) {
    // Accounts connected before contacts were read can't be asked.
    if (!client.account.scopes.some((scope) => scope.endsWith(CONTACTS_SCOPE))) continue;
    for (const person of await contactsOf(client)) {
      const name = person.names?.[0]?.displayName ?? person.nicknames?.[0]?.value;
      const { year, month, day } = person.birthdays?.[0]?.date ?? {};
      if (!name || !month || !day) continue;
      // The next time it comes round. February 29 is March 1 in most years.
      const inYear = (of: number) =>
        new Date(Date.UTC(of, month - 1, day)).toISOString().slice(0, 10);
      const thisYear = Number(today.slice(0, 4));
      const on = inYear(thisYear) >= today ? inYear(thisYear) : inYear(thisYear + 1);
      if (Date.parse(on) - Date.parse(today) > AHEAD_DAYS * DAY_MS) continue;
      const age = year ? Number(on.slice(0, 4)) - year : 0;
      const when = on === today ? "today" : `${dayWords(on)} (${inDays(on, today)})`;
      // The same person can be in two accounts.
      found.set(`${name} ${on}`, {
        name,
        on,
        says: age > 0 ? `${name} turns ${age} ${when}.` : `${name}'s birthday is ${when}.`,
      });
    }
  }
  return [...found.values()].sort((a, b) => a.on.localeCompare(b.on));
}

/** Notifies the owner once of each birthday, a week before. */
export async function tellOfBirthdays(db: Db): Promise<void> {
  const saved = await getSetting<SavedBirthdays>(db, SETTING.birthdays);
  if (!saved?.enabled) return;
  const now = localParts(Date.now(), saved.timezone);
  if (now.hour < NOTIFY_HOUR) return;
  let told = saved.told;
  let error: string | null = null;
  try {
    for (const { name, on, says } of await birthdaysSoon(isoDate(now))) {
      const key = `${on} ${name}`;
      if (told.includes(key)) continue;
      await sendPush(db, { title: `${name}'s birthday`, body: says, url: "/today", tag: key });
      told = [...told, key];
    }
  } catch (problem) {
    error = googleErrorMessage(problem);
  }
  const latest = (await getSetting<SavedBirthdays>(db, SETTING.birthdays)) ?? saved;
  const yesterday = isoDate(addDays(now, -1));
  told = told.filter((key) => key > yesterday);
  await setSetting(db, SETTING.birthdays, { ...latest, told, error });
}

/** Switches it on or off. Gives back what has to be set up first, if anything. */
export async function switchBirthdays(
  db: Db,
  enabled: boolean,
  timezone: string,
): Promise<string | undefined> {
  const accounts = await listAccounts(db);
  if (enabled && !accounts.some(({ scopes }) => scopes.some((s) => s.endsWith(CONTACTS_SCOPE)))) {
    return "Alfred can't read your contacts yet. In Settings, Accounts, connect a Google account and tick contacts.";
  }
  const saved = await getSetting<SavedBirthdays>(db, SETTING.birthdays);
  await setSetting(db, SETTING.birthdays, { told: [], ...saved, enabled, timezone, error: null });
  return undefined;
}

export async function birthdaysState(db: Db): Promise<DayNotice> {
  const saved = await getSetting<SavedBirthdays>(db, SETTING.birthdays);
  return { enabled: saved?.enabled ?? false, error: (saved?.enabled && saved.error) || null };
}

export function startBirthdays(db: Db): void {
  const check = () =>
    void tellOfBirthdays(db).catch((error) =>
      console.error("[alfred] couldn't look for birthdays:", error),
    );
  setInterval(check, CHECK_EVERY_MS).unref();
  check();
}
