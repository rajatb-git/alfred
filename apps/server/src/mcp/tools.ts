import type { McpServerRecord } from "@alfred/shared";
import type { AlfredContext } from "../agent/context";
import { registerToolset, type ToolMap } from "../agent/toolsets";
import { mapLimit } from "../lib/map-limit";
import { services } from "../services";
import { mcpManager } from "./manager";
import { listServers } from "./store";

type Gathered = { server: McpServerRecord; tools: ToolMap; error?: string }[];

// Instructions and tools are built from the same request context; connect once for both.
const gathered = new WeakMap<AlfredContext, Promise<Gathered>>();

/** The saved, switched-on servers this chat asked for (`mcp:<id>` toolsets). */
export function serversFor(ctx: AlfredContext, servers: McpServerRecord[]): McpServerRecord[] {
  const wanted = new Set(
    ctx.toolsets.filter((id) => id.startsWith("mcp:")).map((id) => id.slice("mcp:".length)),
  );
  return servers.filter((server) => server.enabled && wanted.has(server.id));
}

function gather(ctx: AlfredContext): Promise<Gathered> {
  let pending = gathered.get(ctx);
  if (!pending) {
    pending = (async () => {
      const db = services().db;
      const servers = serversFor(ctx, await listServers(db));
      return mapLimit(servers, 4, async (server) => {
        try {
          return { server, tools: (await mcpManager().tools(db, server)).tools };
        } catch (error) {
          return { server, tools: {}, error: (error as Error).message };
        }
      });
    })();
    gathered.set(ctx, pending);
  }
  return pending;
}

const HOME_ASSISTANT_HINTS =
  "Call GetLiveContext before answering about the home's current state or acting on a condition. Name devices and areas as Home Assistant does. Locks, doors, covers, alarms and heating ask the owner first.";

export function describeServer(entry: Gathered[number]): string {
  const { server, tools, error } = entry;
  const prefix = `${server.id}_*`;
  if (error) {
    return `${prefix}: ${server.name} is unreachable right now (${error}). If the owner asks for it, say so and suggest Settings, Connections.`;
  }
  if (Object.keys(tools).length === 0)
    return `${prefix}: ${server.name} offers no tools right now.`;
  return server.kind === "home-assistant"
    ? `${prefix}: the owner's Home Assistant, "${server.name}". ${HOME_ASSISTANT_HINTS}`
    : `${prefix}: tools from the MCP server "${server.name}". Some ask the owner before they run.`;
}

registerToolset({
  id: "mcp",
  describe: async (ctx) => {
    const entries = await gather(ctx);
    return entries.length ? entries.map(describeServer).join("\n- ") : null;
  },
  tools: async (ctx) => Object.assign({}, ...(await gather(ctx)).map((entry) => entry.tools)),
});
