import fs from "node:fs";
import path from "node:path";
import { type Client, createClient } from "@libsql/client";

export type Db = Client;

/** Opens (creating if needed) Alfred's SQLite database inside the data folder. */
export async function openDatabase(dataDir: string, file = "alfred.db"): Promise<Db> {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = createClient({ url: `file:${path.join(dataDir, file)}` });
  await db.execute("PRAGMA journal_mode = WAL");
  await db.execute("PRAGMA foreign_keys = ON");
  await db.execute("PRAGMA busy_timeout = 5000");
  return db;
}

/** An in-memory database for tests. */
export async function openMemoryDatabase(): Promise<Db> {
  const db = createClient({ url: ":memory:" });
  await db.execute("PRAGMA foreign_keys = ON");
  return db;
}

export type Row = Record<string, unknown>;

export async function all<T = Row>(db: Db, sql: string, args: unknown[] = []): Promise<T[]> {
  const result = await db.execute({ sql, args: args as never });
  return result.rows as unknown as T[];
}

export async function one<T = Row>(
  db: Db,
  sql: string,
  args: unknown[] = [],
): Promise<T | undefined> {
  const rows = await all<T>(db, sql, args);
  return rows[0];
}

export async function run(db: Db, sql: string, args: unknown[] = []): Promise<number> {
  const result = await db.execute({ sql, args: args as never });
  return result.rowsAffected;
}
