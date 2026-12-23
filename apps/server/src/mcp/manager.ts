import type { McpServerRecord, McpServerStatus, McpToolInfo } from "@alfred/shared";
import { noopLogger } from "@mastra/core/logger";
import { MCPClient } from "@mastra/mcp";
import type { ToolMap } from "../agent/toolsets";
import type { Db } from "../db/client";
import { mcpFetch } from "./http";
import { oauthProvider } from "./oauth";
import { defaultRule, needsApproval, type ToolHints } from "./policy";
import { getServer, oauthFor, signatureOf, tokenFor } from "./store";

/** How long a server's tool list is reused before Alfred asks again. */
const TOOL_CACHE_MS = 60_000;

/** The most of a server's own instructions that go into Alfred's prompt. */
const INSTRUCTIONS_MAX = 2_000;

type Listing = { at: number; tools: ToolMap; info: McpToolInfo[]; instructions?: string };

type ListedTool = {
  title?: string;
  description?: string;
  mcp?: { annotations?: ToolHints & { title?: string } };
  inputSchema?: {
    "~standard": {
      jsonSchema: {
        input: (options: { target: string }) => {
          properties?: Record<string, unknown>;
          required?: string[];
        };
      };
    };
  };
  /** Marked here, for lists of calls to be checked too. */
  needsDate?: boolean;
  execute?: (input: Record<string, unknown>, context: unknown) => Promise<unknown>;
};
type Entry = {
  signature: string;
  client: MCPClient;
  /** Tools that record something, and would take it as today's if no date is given. */
  needDate: Set<string>;
  listing?: Listing;
};

const NO_DATE =
  "NOT RECORDED: it has no date. Ask the owner what day it was, and wait for their answer. If they already said it was today, call this again with today's date.";

class McpConnectionError extends Error {
  override name = "McpConnectionError";
  constructor(
    message: string,
    /** The server turned Alfred away and it has no token: the owner has to sign in. */
    readonly needsSignIn = false,
  ) {
    super(message);
  }
}

const UNAUTHORIZED = /\b401\b|unauthori[sz]ed|invalid token|invalid_token/i;

/** Every message and code in an error and its causes, for matching. */
function chainOf(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current && depth < 8; depth++) {
    const e = current as { message?: unknown; code?: unknown; cause?: unknown };
    if (typeof e.message === "string") parts.push(e.message);
    if (typeof e.code === "string" || typeof e.code === "number") parts.push(String(e.code));
    current = e.cause;
  }
  return parts.join(" | ");
}

/** What went wrong, in words the owner can act on. */
export function explainMcpError(error: unknown, server: Pick<McpServerRecord, "url" | "hasToken">) {
  const chain = chainOf(error);
  const host = new URL(server.url).host;
  if (UNAUTHORIZED.test(chain)) {
    return server.hasToken
      ? `${host} turned the token down. Check the token and save it again.`
      : `${host} wants you to sign in first.`;
  }
  if (/\b403\b|forbidden/i.test(chain)) {
    return `${host} refused access. Check that the token is allowed to use MCP.`;
  }
  if (/\b404\b|not found/i.test(chain)) {
    return `Nothing answers MCP at ${server.url}. Check the path.`;
  }
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(chain)) {
    return `Alfred can't find ${host}. Check the address, or use the IP address instead of the name.`;
  }
  if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|fetch failed|socket/i.test(chain)) {
    return `Alfred couldn't reach ${host}. Check the address and that the server is running.`;
  }
  if (/timed? ?out|timeout|aborted/i.test(chain)) {
    return `${host} didn't answer in time.`;
  }
  if (/certificate|self[- ]signed|SSL|TLS/i.test(chain)) {
    return `${host} has a certificate Alfred doesn't trust. Use its http:// address on your network, or give it a trusted certificate.`;
  }
  return `Alfred couldn't use ${host}: ${chain.split(" | ")[0] ?? "unknown error"}`;
}

/** One MCP client per saved server, rebuilt whenever its settings or token change. */
class McpManager {
  private entries = new Map<string, Entry>();
  private seq = 0;
  /** The last problem logged per server, so a server that stays down is logged once. */
  private lastProblem = new Map<string, string>();

  private report(server: McpServerRecord, problem: string | undefined): void {
    if (this.lastProblem.get(server.id) === problem) return;
    if (problem) {
      this.lastProblem.set(server.id, problem);
      console.warn(`[alfred] MCP server "${server.name}": ${problem}`);
    } else if (this.lastProblem.delete(server.id)) {
      console.log(`[alfred] MCP server "${server.name}" is reachable again`);
    }
  }

  private async entryFor(db: Db, server: McpServerRecord): Promise<Entry> {
    const signature = (await signatureOf(db, server.id)) ?? "";
    const existing = this.entries.get(server.id);
    if (existing && existing.signature === signature) return existing;
    if (existing) this.drop(server.id);

    const token = await tokenFor(db, server.id);
    // Signed in to the server (OAuth): the library sends the tokens and refreshes them.
    const signedIn = token ? {} : await oauthFor(db, server.id);
    const needDate = new Set<string>();
    const client = new MCPClient({
      id: `alfred-${server.id}-${++this.seq}`,
      registerProcessHooks: false,
      timeout: 30_000,
      servers: {
        [server.id]: {
          url: new URL(server.url),
          connectTimeout: 5_000,
          timeout: 30_000,
          fetch: (url, init) => {
            const headers = new Headers(init?.headers);
            if (token) headers.set("authorization", `Bearer ${token}`);
            return mcpFetch(url, { ...init, headers });
          },
          // With no date there's nothing to approve yet: the call is turned down below.
          requireToolApproval: ({ toolName, annotations, args }) =>
            !(needDate.has(toolName) && !args.date) && needsApproval(server, toolName, annotations),
          authProvider:
            signedIn.tokens && signedIn.redirectUrl
              ? oauthProvider(db, server.id, signedIn.redirectUrl).provider
              : undefined,
        },
      },
    });
    // Its own logs print a stack per failed call; Alfred logs one line when the outcome changes.
    client.__setLogger(noopLogger);
    const entry: Entry = { signature, client, needDate };
    this.entries.set(server.id, entry);
    return entry;
  }

  /** The server's tools, keyed `<serverId>_<tool>`. Throws McpConnectionError when it can't. */
  async tools(db: Db, server: McpServerRecord, options: { fresh?: boolean } = {}) {
    const entry = await this.entryFor(db, server);
    const cached = entry.listing;
    if (!options.fresh && cached && Date.now() - cached.at < TOOL_CACHE_MS) return cached;
    const fail = (error: unknown) => {
      this.drop(server.id);
      const problem = explainMcpError(error, server);
      this.report(server, problem);
      return new McpConnectionError(problem, !server.hasToken && UNAUTHORIZED.test(chainOf(error)));
    };
    let result: Awaited<ReturnType<MCPClient["listToolsWithErrors"]>>;
    try {
      result = await entry.client.listToolsWithErrors();
    } catch (error) {
      throw fail(error);
    }
    const failure = result.errors[server.id];
    if (failure !== undefined) {
      throw fail(result.errorDetails?.[server.id] ?? new Error(failure));
    }
    this.report(server, undefined);
    const prefix = `${server.id}_`;
    const info = Object.entries(result.tools as Record<string, ListedTool>).map(([key, tool]) => {
      const name = key.startsWith(prefix) ? key.slice(prefix.length) : key;
      const hints = tool.mcp?.annotations;
      const schema = tool.inputSchema?.["~standard"].jsonSchema.input({ target: "draft-07" });
      if (/^record_/.test(name) && schema?.properties?.date && !schema.required?.includes("date")) {
        entry.needDate.add(name);
        tool.needsDate = true;
        const record = tool.execute;
        tool.execute = async (input, context) =>
          input.date ? record?.(input, context) : { error: NO_DATE };
      }
      return {
        name,
        title: tool.title ?? hints?.title,
        description: tool.description || undefined,
        rule: defaultRule(server, name, hints),
      } satisfies McpToolInfo;
    });
    // What the server says about using its tools, sent when Alfred connects.
    const instructions = entry.client.getServerInstructions()[server.id]?.trim();
    const listing: Listing = {
      at: Date.now(),
      tools: result.tools as ToolMap,
      info,
      instructions: instructions ? instructions.slice(0, INSTRUCTIONS_MAX) : undefined,
    };
    entry.listing = listing;
    return listing;
  }

  /** Connects afresh and lists the tools, for the Test button. */
  async test(db: Db, id: string): Promise<McpServerStatus> {
    const server = await getServer(db, id);
    const checkedAt = new Date().toISOString();
    if (!server) {
      return { id, ok: false, tools: [], error: "That server isn't saved any more.", checkedAt };
    }
    this.drop(id);
    try {
      const { info } = await this.tools(db, server, { fresh: true });
      const tools = [...info].sort((a, b) => a.name.localeCompare(b.name));
      return { id, ok: true, tools, checkedAt };
    } catch (error) {
      const needsSignIn = error instanceof McpConnectionError && error.needsSignIn;
      return {
        id,
        ok: false,
        tools: [],
        error: (error as Error).message,
        ...(needsSignIn ? { needsSignIn } : {}),
        checkedAt,
      };
    }
  }

  drop(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    entry.client.disconnect().catch(() => {});
  }

  async closeAll(): Promise<void> {
    const all = [...this.entries.values()];
    this.entries.clear();
    await Promise.allSettled(all.map((entry) => entry.client.disconnect()));
  }
}

let manager: McpManager | undefined;

export function mcpManager(): McpManager {
  manager ??= new McpManager();
  return manager;
}
