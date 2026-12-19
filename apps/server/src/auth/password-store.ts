import type { Services } from "../services";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { hashPassword } from "./password";

export async function getPasswordHash(
  s: Pick<Services, "config" | "db">,
): Promise<string | undefined> {
  return s.config.passwordHash ?? (await getSetting<string>(s.db, SETTING.passwordHash));
}

export async function setPassword(s: Pick<Services, "db">, password: string): Promise<void> {
  await setSetting(s.db, SETTING.passwordHash, await hashPassword(password));
}
