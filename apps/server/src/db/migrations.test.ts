import { describe, expect, it } from "vitest";
import { openMemoryDatabase } from "./client";
import { MIGRATIONS, migrate } from "./migrations";

describe("migrate", () => {
  it("creates every table and is idempotent", async () => {
    const db = await openMemoryDatabase();
    await migrate(db);
    await migrate(db);
    const version = await db.execute("PRAGMA user_version");
    expect(Number(version.rows[0]?.user_version)).toBe(MIGRATIONS.length);
    const tables = await db.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    );
    const names = tables.rows.map((row) => row.name);
    for (const table of [
      "feedback",
      "google_accounts",
      "mcp_servers",
      "memory_facts",
      "messages",
      "oauth_states",
      "sessions",
      "settings",
      "threads",
      "uploads",
    ]) {
      expect(names).toContain(table);
    }
  });
});
