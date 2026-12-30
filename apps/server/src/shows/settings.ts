import type { Db } from "../db/client";
import { getSetting, SETTING, setSetting } from "../settings/store";

type ShowSettings = {
  /** Sealed. */
  key?: string;
  notify: boolean;
  /** Where the owner lives, as US, as each country has its own services. */
  region: string;
  timezone: string;
  /** The streaming services they have. */
  services: string[];
  /** Suggestions they don't want to see again. */
  dismissed: string[];
  /** The day of the last look for news, and what went wrong with it. */
  checkedOn?: string;
  error?: string;
};

export const showSettings = async (db: Db): Promise<ShowSettings> => ({
  notify: true,
  region: "US",
  timezone: "UTC",
  services: [],
  dismissed: [],
  ...(await getSetting<Partial<ShowSettings>>(db, SETTING.shows)),
});

export const changeShowSettings = async (db: Db, change: Partial<ShowSettings>): Promise<void> =>
  setSetting(db, SETTING.shows, { ...(await showSettings(db)), ...change });
