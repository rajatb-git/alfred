/** `mcp_ab12CD34_add_note` → the server's id and the tool's own name. */
export function parseMcpToolName(name: string): { serverId: string; tool: string } | null {
  const match = /^(mcp_[A-Za-z0-9]+)_(.+)$/.exec(name);
  return match ? { serverId: match[1]!, tool: match[2]! } : null;
}

export const isMcpToolName = (name: string) => parseMcpToolName(name) !== null;

type McpContent = { type: string; text?: string };

/** The text an MCP tool answered with, and whether it said it failed. */
export function resultText(result: unknown): { text: string; isError: boolean } | undefined {
  if (result === undefined || result === null) return undefined;
  if (typeof result === "string") return { text: result, isError: false };
  const value = result as { content?: McpContent[]; isError?: boolean; error?: string };
  if (typeof value.error === "string") return { text: value.error, isError: true };
  const text = (value.content ?? [])
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text)
    .join("\n");
  return { text: text || JSON.stringify(result), isError: value.isError === true };
}

/** `good_night` → "Good night". */
export const humanise = (name: string) => {
  const spaced = name
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
};
