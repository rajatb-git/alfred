import type { Mastra } from "@mastra/core/mastra";
import type { Config } from "./config";
import type { Db } from "./db/client";

/** Long-lived dependencies, created once at startup (or per test) and read by tools and routes. */
export type Services = {
  config: Config;
  db: Db;
  mastra: Mastra;
};

let current: Services | undefined;

export function setServices(next: Services): void {
  current = next;
}

export function services(): Services {
  if (!current) throw new Error("Services are not initialised");
  return current;
}
