import type { McpApprovalMode, McpServerKind, McpServerRecord } from "@alfred/shared";
import { seal, unseal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { newId } from "../lib/ids";

type Row = {
  id: string;
  name: string;
  kind: string;
  url: string;
  transport: string;
  token: string | null;
  enabled: number;
  approval: string;
  tool_overrides: string;
  created_at: string;
};

export class McpStoreError extends Error {
  override name = "McpStoreError";
}

const toRecord = (row: Row): McpServerRecord => ({
  id: row.id,
  name: row.name,
  kind: row.kind as McpServerKind,
  url: row.url,
  transport: row.transport === "sse" ? "sse" : "http",
  hasToken: Boolean(row.token),
  enabled: row.enabled === 1,
  approval: row.approval as McpApprovalMode,
  toolOverrides: JSON.parse(row.tool_overrides) as McpServerRecord["toolOverrides"],
  createdAt: row.created_at,
});

/** A server's URL as Alfred will call it: http or https, with no credentials or fragment. */
export function checkServerUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new McpStoreError("That isn't a web address. Start it with http:// or https://.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new McpStoreError("Use an http:// or https:// address.");
  }
  if (url.username || url.password) {
    throw new McpStoreError("Leave the username and password out of the address; use the token.");
  }
  url.hash = "";
  return url.href;
}

/**
 * Home Assistant serves MCP at `/api/mcp`. Accepts the address people copy from the browser,
 * with or without that path or a page path such as `/lovelace/0`.
 */
export function homeAssistantUrl(base: string): string {
  const url = new URL(checkServerUrl(base));
  url.search = "";
  url.pathname = "/api/mcp";
  return url.href;
}

/** The address a person typed, for showing back to them: Home Assistant without `/api/mcp`. */
export function homeAssistantBase(url: string): string {
  const parsed = new URL(url);
  parsed.pathname = "/";
  return parsed.href.replace(/\/$/, "");
}

async function row(db: Db, id: string): Promise<Row | undefined> {
  const result = await db.execute({ sql: "SELECT * FROM mcp_servers WHERE id = ?", args: [id] });
  return result.rows[0] as unknown as Row | undefined;
}

export async function listServers(db: Db): Promise<McpServerRecord[]> {
  const result = await db.execute("SELECT * FROM mcp_servers ORDER BY created_at ASC");
  return (result.rows as unknown as Row[]).map(toRecord);
}

export async function getServer(db: Db, id: string): Promise<McpServerRecord | undefined> {
  const found = await row(db, id);
  return found ? toRecord(found) : undefined;
}

/** The server's token, decrypted, if it has one. */
export async function tokenFor(db: Db, id: string): Promise<string | undefined> {
  const found = await row(db, id);
  return found?.token ? unseal(found.token) : undefined;
}

/** Changes whenever the server's settings or token change; the manager rebuilds on a change. */
export async function signatureOf(db: Db, id: string): Promise<string | undefined> {
  const found = await row(db, id);
  return found ? JSON.stringify(found) : undefined;
}

export type NewServer = {
  name: string;
  kind: McpServerKind;
  url: string;
  token?: string;
  transport?: "http" | "sse";
  approval?: McpApprovalMode;
};

export async function createServer(db: Db, input: NewServer): Promise<McpServerRecord> {
  const id = newId("mcp", 8);
  const url =
    input.kind === "home-assistant" ? homeAssistantUrl(input.url) : checkServerUrl(input.url);
  const token = input.token?.trim();
  await db.execute({
    sql: `INSERT INTO mcp_servers (id, name, kind, url, transport, token, enabled, approval, tool_overrides, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 1, ?, '{}', ?)`,
    args: [
      id,
      input.name.trim(),
      input.kind,
      url,
      input.transport ?? "http",
      token ? seal(token) : null,
      input.approval ?? "ask-actions",
      new Date().toISOString(),
    ],
  });
  return (await getServer(db, id))!;
}

export type ServerPatch = {
  name?: string;
  url?: string;
  /** A new token; null removes it. */
  token?: string | null;
  enabled?: boolean;
  approval?: McpApprovalMode;
  toolOverrides?: McpServerRecord["toolOverrides"];
};

export async function updateServer(
  db: Db,
  id: string,
  patch: ServerPatch,
): Promise<McpServerRecord | undefined> {
  const current = await getServer(db, id);
  if (!current) return undefined;
  const sets: string[] = [];
  const args: (string | number | null)[] = [];
  const set = (column: string, value: string | number | null) => {
    sets.push(`${column} = ?`);
    args.push(value);
  };
  if (patch.name !== undefined) set("name", patch.name.trim());
  if (patch.url !== undefined) {
    set(
      "url",
      current.kind === "home-assistant" ? homeAssistantUrl(patch.url) : checkServerUrl(patch.url),
    );
  }
  if (patch.token !== undefined) {
    const token = patch.token?.trim();
    set("token", token ? seal(token) : null);
  }
  if (patch.enabled !== undefined) set("enabled", patch.enabled ? 1 : 0);
  if (patch.approval !== undefined) set("approval", patch.approval);
  if (patch.toolOverrides !== undefined) set("tool_overrides", JSON.stringify(patch.toolOverrides));
  if (sets.length > 0) {
    await db.execute({
      sql: `UPDATE mcp_servers SET ${sets.join(", ")} WHERE id = ?`,
      args: [...args, id],
    });
  }
  return getServer(db, id);
}

export async function removeServer(db: Db, id: string): Promise<boolean> {
  const result = await db.execute({ sql: "DELETE FROM mcp_servers WHERE id = ?", args: [id] });
  return result.rowsAffected > 0;
}
