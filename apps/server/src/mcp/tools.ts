import type { McpServerRecord } from "@alfred/shared";
import type { AlfredContext } from "../agent/context";
import { registerToolset, type ToolMap } from "../agent/toolsets";
import { mapLimit } from "../lib/map-limit";
import { services } from "../services";
import { importFileTool } from "./import-file";
import { mcpManager } from "./manager";
import { runManyTool } from "./run-many";
import { listServers } from "./store";

type Gathered = {
  server: McpServerRecord;
  tools: ToolMap;
  instructions?: string;
  error?: string;
}[];

// Instructions and tools are built from the same request context; connect once for both.
const gathered = new WeakMap<AlfredContext, Promise<Gathered>>();

/** The saved, switched-on servers this chat asked for (`mcp:<id>` toolsets). */
function serversFor(ctx: AlfredContext, servers: McpServerRecord[]): McpServerRecord[] {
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
          const listing = await mcpManager().tools(db, server);
          const { info, instructions } = listing;
          const tools = { ...listing.tools };
          const names = info.flatMap(({ name, rule }) =>
            rule === "ask" && /^(record|add|create)_/.test(name) ? [name] : [],
          );
          // Out loud there's no list to look over.
          if (!names.length || ctx.voice) return { server, tools, instructions };
          // Portfolio Dashboard lists its importer among the routes of call_api.
          const routes = info.find(({ name }) => name === "call_api")?.description ?? "";
          if (routes.includes("/import/preview")) {
            const importFile = importFileTool(server, tools);
            tools[importFile.id] = importFile;
          }
          const runMany = runManyTool(server, tools, names);
          // Small models go by the tool they were about to use, so that one points to the list.
          const listed = Object.fromEntries(
            names.map((name) => {
              const tool = tools[`${server.id}_${name}`];
              const description = `For ONE only. For two or more, use ${runMany.id} instead. ${tool.description}`;
              return [`${server.id}_${name}`, { ...tool, description }];
            }),
          );
          return { server, tools: { ...tools, ...listed, [runMany.id]: runMany }, instructions };
        } catch (error) {
          return { server, tools: {}, error: (error as Error).message };
        }
      });
    })();
    gathered.set(ctx, pending);
  }
  return pending;
}

function describeServer(entry: Gathered[number]): string {
  const { server, tools, instructions, error } = entry;
  const prefix = `${server.id}_*`;
  if (error) {
    return `${prefix}: ${server.name} is unreachable right now (${error}). If the owner asks for it, say so and suggest Settings, Connections.`;
  }
  if (Object.keys(tools).length === 0)
    return `${prefix}: ${server.name} offers no tools right now.`;
  const line = `${prefix}: tools from the MCP server "${server.name}". Some ask the owner before they run.`;
  if (!instructions) return line;
  const indented = instructions.replace(/\n/g, "\n  ");
  return `${line} The server's own notes on using them:\n  ${indented}`;
}

registerToolset({
  id: "mcp",
  // Each server is a group to load; one with no tools to give is only mentioned.
  describe: async (ctx) => {
    const empty = (await gather(ctx)).filter((entry) => Object.keys(entry.tools).length === 0);
    return empty.length ? empty.map(describeServer).join("\n- ") : null;
  },
  groups: async (ctx) =>
    (await gather(ctx))
      .filter((entry) => Object.keys(entry.tools).length > 0)
      .map((entry) => {
        const { server } = entry;
        const tools = Object.keys(entry.tools);
        // The first few names say what the server is for, as MCP gives no short description.
        const names = tools.slice(0, 8).map((tool) => tool.slice(server.id.length + 1));
        return {
          name: server.name.toLowerCase(),
          summary: `${names.join(", ")}${tools.length > 8 ? " and more" : ""}`,
          notes: describeServer(entry),
          tools,
        };
      }),
  tools: async (ctx) => Object.assign({}, ...(await gather(ctx)).map((entry) => entry.tools)),
});
