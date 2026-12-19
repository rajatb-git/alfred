import type { Agent } from "@mastra/core/agent";
import type { Config } from "./config";

/** The agents registered on the Mastra instance. */
export function createAgents(_config: Config): Record<string, Agent> {
  return {};
}
