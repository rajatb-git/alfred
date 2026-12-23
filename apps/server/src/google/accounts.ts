import type { GoogleAccountRecord, GoogleAccountStatus } from "@alfred/shared";
import { seal, unseal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { newId } from "../lib/ids";

type Row = {
  id: string;
  email: string;
  name: string | null;
  picture: string | null;
  label: string | null;
  is_default: number;
  status: string;
  scopes: string;
  refresh_token: string;
  created_at: string;
};

export class GoogleAccountError extends Error {
  override name = "GoogleAccountError";
}

const toRecord = (row: Row): GoogleAccountRecord => ({
  id: row.id,
  email: row.email,
  name: row.name ?? undefined,
  picture: row.picture ?? undefined,
  label: row.label ?? undefined,
  isDefault: row.is_default === 1,
  status: row.status as GoogleAccountStatus,
  scopes: JSON.parse(row.scopes) as string[],
  createdAt: row.created_at,
});

async function rows(db: Db): Promise<Row[]> {
  const result = await db.execute(
    "SELECT * FROM google_accounts ORDER BY is_default DESC, created_at ASC",
  );
  return result.rows as unknown as Row[];
}

export async function listAccounts(db: Db): Promise<GoogleAccountRecord[]> {
  return (await rows(db)).map(toRecord);
}

async function getAccount(db: Db, id: string): Promise<GoogleAccountRecord | undefined> {
  const result = await db.execute({
    sql: "SELECT * FROM google_accounts WHERE id = ?",
    args: [id],
  });
  const row = result.rows[0] as unknown as Row | undefined;
  return row ? toRecord(row) : undefined;
}

/** The account's refresh token, decrypted. */
export async function refreshTokenFor(db: Db, id: string): Promise<string> {
  const result = await db.execute({
    sql: "SELECT refresh_token FROM google_accounts WHERE id = ?",
    args: [id],
  });
  const sealed = result.rows[0]?.refresh_token;
  if (typeof sealed !== "string")
    throw new GoogleAccountError("That Google account isn't connected.");
  return unseal(sealed);
}

/** Saves a newly connected account, or updates the one with the same address. */
export async function saveAccount(
  db: Db,
  input: {
    email: string;
    name?: string;
    picture?: string;
    scopes: string[];
    refreshToken?: string;
  },
): Promise<GoogleAccountRecord> {
  const now = new Date().toISOString();
  const existing = (await rows(db)).find((row) => row.email === input.email);
  if (existing) {
    await db.execute({
      sql: `UPDATE google_accounts SET name = ?, picture = ?, scopes = ?, status = 'ok',
            refresh_token = COALESCE(?, refresh_token), updated_at = ? WHERE id = ?`,
      args: [
        input.name ?? null,
        input.picture ?? null,
        JSON.stringify(input.scopes),
        input.refreshToken ? seal(input.refreshToken) : null,
        now,
        existing.id,
      ],
    });
    return (await getAccount(db, existing.id))!;
  }
  if (!input.refreshToken) {
    throw new GoogleAccountError(
      "Google didn't send a refresh token. Remove Alfred at myaccount.google.com/permissions, then connect again.",
    );
  }
  const id = newId("gacc", 16);
  const first = (await rows(db)).length === 0;
  await db.execute({
    sql: `INSERT INTO google_accounts (id, email, name, picture, is_default, status, scopes, refresh_token, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'ok', ?, ?, ?, ?)`,
    args: [
      id,
      input.email,
      input.name ?? null,
      input.picture ?? null,
      first ? 1 : 0,
      JSON.stringify(input.scopes),
      seal(input.refreshToken),
      now,
      now,
    ],
  });
  return (await getAccount(db, id))!;
}

export async function updateAccount(
  db: Db,
  id: string,
  patch: { label?: string | null; isDefault?: boolean },
): Promise<GoogleAccountRecord | undefined> {
  const account = await getAccount(db, id);
  if (!account) return undefined;
  const now = new Date().toISOString();
  if (patch.label !== undefined) {
    const label = patch.label?.trim() || null;
    await db.execute({
      sql: "UPDATE google_accounts SET label = ?, updated_at = ? WHERE id = ?",
      args: [label, now, id],
    });
  }
  if (patch.isDefault) {
    await db.batch(
      [
        "UPDATE google_accounts SET is_default = 0",
        {
          sql: "UPDATE google_accounts SET is_default = 1, updated_at = ? WHERE id = ?",
          args: [now, id],
        },
      ],
      "write",
    );
  }
  return getAccount(db, id);
}

/** Gives back whether that's a change. */
export async function setAccountStatus(db: Db, id: string, status: GoogleAccountStatus) {
  const { rowsAffected } = await db.execute({
    sql: "UPDATE google_accounts SET status = ?, updated_at = ? WHERE id = ? AND status <> ?",
    args: [status, new Date().toISOString(), id, status],
  });
  return rowsAffected > 0;
}

/** Removes the account and hands back its refresh token, so it can be revoked. */
export async function removeAccount(db: Db, id: string): Promise<string | undefined> {
  const account = await getAccount(db, id);
  if (!account) return undefined;
  const token = await refreshTokenFor(db, id).catch(() => undefined);
  await db.execute({ sql: "DELETE FROM google_accounts WHERE id = ?", args: [id] });
  if (account.isDefault) {
    await db.execute(
      "UPDATE google_accounts SET is_default = 1 WHERE id = (SELECT id FROM google_accounts ORDER BY created_at LIMIT 1)",
    );
  }
  return token ?? "";
}

/**
 * The account a tool means: by id, email or label (any case), else the default. With only one
 * account connected, that one. Throws a message Alfred can pass on when there's none.
 */
export async function resolveAccount(db: Db, ref?: string): Promise<GoogleAccountRecord> {
  const accounts = await listAccounts(db);
  if (!accounts.length) {
    throw new GoogleAccountError(
      "No Google account is connected. The owner can connect one in Settings.",
    );
  }
  if (!ref?.trim()) return accounts.find((a) => a.isDefault) ?? accounts[0]!;
  const want = ref.trim().toLowerCase();
  const match =
    accounts.find((a) => a.id === ref) ??
    accounts.find((a) => a.email === want) ??
    accounts.find((a) => a.label?.toLowerCase() === want) ??
    accounts.find((a) => a.email.split("@")[0] === want);
  // With one account there's nothing to choose: a model's guess at a name still means that one.
  if (!match && accounts.length === 1) return accounts[0]!;
  if (!match) {
    const known = accounts.map((a) => (a.label ? `${a.label} (${a.email})` : a.email)).join(", ");
    throw new GoogleAccountError(
      `There's no connected account called "${ref}". Connected: ${known}.`,
    );
  }
  return match;
}

/** One line naming the connected accounts, for Alfred's instructions. */
export async function describeAccounts(db: Db): Promise<string> {
  const accounts = await listAccounts(db);
  return accounts
    .map((a) => {
      const notes = [
        a.label,
        a.isDefault && "default",
        a.status !== "ok" && "needs reconnecting",
      ].filter(Boolean);
      return notes.length ? `${a.email} (${notes.join(", ")})` : a.email;
    })
    .join(", ");
}
