export type McpFetch = (url: string | URL, init?: RequestInit) => Promise<Response>;

const real: McpFetch = (url, init) => fetch(url, init);

let impl: McpFetch = real;

/**
 * Tests answer MCP requests in-process; null restores the network. MCP servers often live on
 * the LAN, so this is a plain fetch with no proxy or address checks.
 */
export function setMcpFetch(fetcher: McpFetch | null): void {
  impl = fetcher ?? real;
}

export const mcpFetch: McpFetch = (url, init) => impl(url, init);
