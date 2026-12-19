import path from "node:path";
import type { Agent } from "@mastra/core/agent";
import { Mastra } from "@mastra/core/mastra";
import { LibSQLStore } from "@mastra/libsql";
import type { Config } from "../config";

/** Mastra keeps its own tables (run snapshots for approvals) in a separate file. */
export function createMastra(config: Config, agents: Record<string, Agent>): Mastra {
  return new Mastra({
    agents,
    storage: new LibSQLStore({
      id: "alfred-mastra",
      url: `file:${path.join(config.dataDir, "mastra.db")}`,
    }),
  });
}
