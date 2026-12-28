import type { Db } from "../db/client";
import { mcpManager } from "../mcp/manager";
import { listServers } from "../mcp/store";

const ACCOUNTS = "get_accounts";

type Said = { content?: { text?: string }[] };

/**
 * What each investment account is worth, the largest first, from the Portfolio Dashboard. Undefined
 * when it isn't connected. `getPage` reads one of its addresses, for what the accounts don't say.
 */
export async function readAccounts(db: Db) {
  for (const server of (await listServers(db)).filter(({ enabled }) => enabled)) {
    const { info, tools } = await mcpManager()
      .tools(db, server)
      .catch((error) => {
        // Any other server that's down has nothing to do with this.
        if (/portfolio/i.test(server.name)) throw error;
        return { info: [], tools: {} as Record<string, never> };
      });
    if (!info.some(({ name }) => name === ACCOUNTS)) continue;
    const said = await tools[`${server.id}_${ACCOUNTS}`].execute({}, {});
    const { accounts } = JSON.parse(said.content[0].text) as {
      accounts: { id: string; name: string; totalValue: number }[];
    };
    return {
      accounts: accounts
        .filter(({ totalValue }) => totalValue)
        .sort((a, b) => b.totalValue - a.totalValue),
      getPage: (path: string): Promise<Said | undefined> =>
        tools[`${server.id}_call_api`]?.execute({ method: "GET", path }, {}),
    };
  }
  return undefined;
}
