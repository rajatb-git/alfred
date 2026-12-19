import type { McpServerRecord, McpToolRule } from "@alfred/shared";

export type ToolHints = { readOnlyHint?: boolean; destructiveHint?: boolean };

const READ_VERBS = new Set([
  "get",
  "list",
  "search",
  "find",
  "read",
  "fetch",
  "query",
  "lookup",
  "describe",
  "show",
  "status",
]);

/** The first word of `get_weather`, `getWeather` or `GetWeather`. */
const firstWord = (name: string) => (/^[A-Za-z][a-z]*/.exec(name)?.[0] ?? "").toLowerCase();

/**
 * Whether Alfred must ask before this MCP tool runs. Annotations are hints from the server,
 * so they only ever let a read through.
 */
export function needsApproval(
  server: Pick<McpServerRecord, "approval" | "toolOverrides">,
  toolName: string,
  hints?: ToolHints,
): boolean {
  const override = server.toolOverrides[toolName];
  if (override) return override === "ask";
  if (server.approval === "always") return true;
  if (server.approval === "never") return false;
  if (hints?.readOnlyHint === true) return false;
  return !READ_VERBS.has(firstWord(toolName));
}

/** What a tool does with no per-tool choice, for Settings. */
export function defaultRule(
  server: Pick<McpServerRecord, "approval">,
  toolName: string,
  hints?: ToolHints,
): McpToolRule {
  return needsApproval({ ...server, toolOverrides: {} }, toolName, hints) ? "ask" : "auto";
}
