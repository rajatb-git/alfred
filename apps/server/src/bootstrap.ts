import type { Agent } from "@mastra/core/agent";
import { type Config, loadConfig } from "./config";
import { openDatabase } from "./db/client";
import { migrate } from "./db/migrations";
import { createMastra } from "./mastra";
import { type Services, setServices } from "./services";

// Mastra and its CLI send anonymous usage data unless told not to. Alfred is private.
process.env.MASTRA_TELEMETRY_DISABLED ??= "1";

/** Opens the database, runs migrations and wires the long-lived services. */
export async function bootstrap(
  agents: (config: Config) => Record<string, Agent> = () => ({}),
  config: Config = loadConfig(),
): Promise<Services> {
  const db = await openDatabase(config.dataDir);
  await migrate(db);
  const mastra = createMastra(config, agents(config));
  const services: Services = { config, db, mastra };
  setServices(services);
  return services;
}
