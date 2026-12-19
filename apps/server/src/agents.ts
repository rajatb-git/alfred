import type { Agent } from "@mastra/core/agent";
import { ALFRED_AGENT_ID, createAlfredAgent } from "./agent/alfred";
import type { Config } from "./config";
import "./tools";

/** The agents registered on the Mastra instance. */
export function createAgents(_config: Config): Record<string, Agent> {
  return { [ALFRED_AGENT_ID]: createAlfredAgent() };
}
