import type { Agent } from "@mastra/core/agent";
import { type Config, loadConfig } from "./config";
import { openDatabase } from "./db/client";
import { migrate } from "./db/migrations";
import { createMastra } from "./mastra";
import { type Services, setServices } from "./services";
import { getSetting, SETTING } from "./settings/store";

// Mastra and its CLI send anonymous usage data unless told not to. Alfred is private.
process.env.MASTRA_TELEMETRY_DISABLED ??= "1";

/** Opens the database, runs migrations and wires the long-lived services. */
export async function bootstrap(
  agents: (config: Config) => Record<string, Agent> = () => ({}),
  config: Config = loadConfig(),
): Promise<Services> {
  const db = await openDatabase(config.dataDir);
  await migrate(db);
  // The Ollama address set in the app wins over OLLAMA_URL in the settings file.
  config.ollamaUrl = (await getSetting<string>(db, SETTING.ollamaUrl)) ?? config.ollamaUrl;
  config.ollamaNumCtx = (await getSetting<number>(db, SETTING.ollamaNumCtx)) ?? config.ollamaNumCtx;
  const mastra = createMastra(config, agents(config));
  const services: Services = { config, db, mastra };
  setServices(services);
  return services;
}
