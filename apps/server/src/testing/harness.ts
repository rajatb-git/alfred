import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Agent } from "@mastra/core/agent";
import type { Hono } from "hono";
import { type AppEnv, createApp, type ProtectedRoutes } from "../app";
import { setPassword } from "../auth/password-store";
import { type Config, loadConfig } from "../config";
import { openMemoryDatabase } from "../db/client";
import { migrate } from "../db/migrations";
import { createMastra } from "../mastra";
import { type Services, setServices } from "../services";

export const TEST_PASSWORD = "correct horse battery";

export type Harness = {
  services: Services;
  app: Hono<AppEnv>;
  dataDir: string;
  /** Sends a request with the logged-in session cookie. */
  request: (path: string, init?: RequestInit) => Promise<Response>;
  /** Sends a request without any cookie. */
  anonymous: (path: string, init?: RequestInit) => Promise<Response>;
  cookie: string;
};

export async function createHarness(
  options: {
    env?: Record<string, string>;
    agents?: Record<string, Agent>;
    routes?: ProtectedRoutes[];
    configure?: (config: Config) => void;
    /** A first visit: no password set and nobody signed in. */
    fresh?: boolean;
  } = {},
): Promise<Harness> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "alfred-test-"));
  const config = loadConfig({
    // A real Ollama on this machine would answer, slowly, where a test expects no model.
    OLLAMA_URL: "http://127.0.0.1:9",
    NODE_ENV: "test",
    DATA_DIR: dataDir,
    WEB_DIST: path.join(dataDir, "web"),
    ...options.env,
  });
  options.configure?.(config);
  const db = await openMemoryDatabase();
  await migrate(db);
  const mastra = createMastra(config, options.agents ?? {});
  const services: Services = { config, db, mastra };
  setServices(services);
  if (!options.fresh) await setPassword(services, TEST_PASSWORD);
  const app = await createApp(services, options.routes ?? []);

  const login = options.fresh
    ? undefined
    : await app.request("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: TEST_PASSWORD }),
      });
  const cookie = (login?.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

  const withCookie = (init: RequestInit = {}, extra?: string) => {
    const headers = new Headers(init.headers);
    if (extra) headers.set("cookie", extra);
    if (init.body && typeof init.body === "string" && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    return { ...init, headers };
  };

  return {
    services,
    app,
    dataDir,
    cookie,
    request: async (p, init) => app.request(p, withCookie(init, cookie)),
    anonymous: async (p, init) => app.request(p, withCookie(init)),
  };
}

export const json = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
