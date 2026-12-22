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

  it("moves a Home Assistant saved as an MCP server into its own setting", async () => {
    const db = await openMemoryDatabase();
    // The database as it was before the move, the third migration.
    for (const statements of MIGRATIONS.slice(0, 2)) await db.batch(statements, "write");
    await db.execute("PRAGMA user_version = 2");
    await db.execute(
      `INSERT INTO mcp_servers (id, name, kind, url, transport, token, enabled, approval, tool_overrides, created_at)
       VALUES ('mcp_1', 'Fernhill', 'home-assistant', 'http://ha.local:8123/api/mcp', 'http', 'v1.sealed', 1, 'ask-actions', '{}', '2026-12-01T10:00:00.000Z'),
              ('mcp_2', 'Notes', 'generic', 'http://notes.local/mcp', 'http', NULL, 1, 'ask-actions', '{}', '2026-12-02T10:00:00.000Z')`,
    );
    await migrate(db);
    const saved = await db.execute("SELECT value FROM settings WHERE key = 'home.assistant'");
    expect(JSON.parse(String(saved.rows[0]?.value))).toEqual({
      name: "Fernhill",
      url: "http://ha.local:8123",
      token: "v1.sealed",
      connectedAt: "2026-12-01T10:00:00.000Z",
    });
    const left = await db.execute("SELECT id FROM mcp_servers");
    expect(left.rows.map((r) => r.id)).toEqual(["mcp_2"]);
  });

  it("keeps the manuals that were saved before products had upkeep", async () => {
    const db = await openMemoryDatabase();
    const upTo = MIGRATIONS.findIndex((statements) => statements.join().includes("manuals_new"));
    for (const statements of MIGRATIONS.slice(0, upTo)) await db.batch(statements, "write");
    await db.execute(`PRAGMA user_version = ${upTo}`);
    await db.execute(
      `INSERT INTO manuals (id, product, model, upload_id, source_url, created_at)
       VALUES ('man_1', 'Espresso machine', 'Breville BES500', 'upl_1', NULL, '2026-12-22')`,
    );
    await migrate(db);
    const { rows } = await db.execute("SELECT product, upload_id, warranty_until FROM manuals");
    expect({ ...rows[0] }).toMatchObject({
      product: "Espresso machine",
      upload_id: "upl_1",
      warranty_until: null,
    });
  });
});
