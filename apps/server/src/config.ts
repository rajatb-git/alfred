import path from "node:path";
import { z } from "zod";

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalString = z.preprocess(emptyToUndefined, z.string().optional());
const optionalUrl = z.preprocess(emptyToUndefined, z.url().optional());
const flag = z.preprocess(
  (value) =>
    typeof value === "string" ? ["1", "true", "yes", "on"].includes(value.toLowerCase()) : value,
  z.boolean().default(false),
);

const envSchema = z.object({
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(["development", "production", "test"]).default("development"),
  ),
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).default(4111)),
  HOST: z.preprocess(emptyToUndefined, z.string().default("0.0.0.0")),
  PUBLIC_URL: optionalUrl,
  DATA_DIR: optionalString,
  WEB_DIST: optionalString,
  OLLAMA_URL: z.preprocess(emptyToUndefined, z.url().default("http://127.0.0.1:11434")),
  OLLAMA_EMBED_MODEL: optionalString,
  DEFAULT_MODEL: optionalString,
  OLLAMA_NUM_CTX: z.preprocess(emptyToUndefined, z.coerce.number().int().min(2048).default(32768)),
  SEARXNG_URL: optionalUrl,
  BRAVE_API_KEY: optionalString,
  TAVILY_API_KEY: optionalString,
  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  ALFRED_PASSWORD_HASH: optionalString,
  ALFRED_SETUP_CODE: optionalString,
  TRUST_PROXY: flag,
  UPLOAD_MAX_MB: z.preprocess(emptyToUndefined, z.coerce.number().positive().default(50)),
  ALFRED_FAKE_MODEL: flag,
  ALFRED_FAKE_SERVICES: flag,
  LOG_LEVEL: z.preprocess(
    emptyToUndefined,
    z.enum(["debug", "info", "warn", "error"]).default("info"),
  ),
});

/** Alfred's skills, next to src/ and dist/ (this file is bundled into dist/index.js). */
export const SKILLS_DIR = path.join(import.meta.dirname, "..", "skills");
export type Config = {
  env: "development" | "production" | "test";
  port: number;
  host: string;
  publicUrl: string;
  dataDir: string;
  webDist: string;
  ollamaUrl: string;
  ollamaEmbedModel?: string;
  /** Context window Alfred asks Ollama for (capped at what the model supports). */
  ollamaNumCtx: number;
  defaultModel?: string;
  searxngUrl?: string;
  braveApiKey?: string;
  tavilyApiKey?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  passwordHash?: string;
  /** The code that first-time setup asks for; random, and printed at startup, unless set. */
  setupCode?: string;
  /** Behind a reverse proxy (Caddy, nginx): read the client's address from X-Forwarded-For. */
  trustProxy: boolean;
  uploadMaxBytes: number;
  fakeModel: boolean;
  /** A pretend Google, Home Assistant, Proxmox, Paperless and web, for tests and demos. On with fakeModel too. */
  fakeServices: boolean;
  logLevel: "debug" | "info" | "warn" | "error";
  secureCookies: boolean;
};

export class ConfigError extends Error {
  override name = "ConfigError";
}

const stripTrailingSlash = (value: string) => value.replace(/\/+$/, "");

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new ConfigError(`Invalid configuration: ${issues}`);
  }
  const e = parsed.data;
  const production = e.NODE_ENV === "production";
  const publicUrl = stripTrailingSlash(e.PUBLIC_URL ?? `http://localhost:${e.PORT}`);
  const dataDir = path.resolve(e.DATA_DIR ?? (production ? "/var/lib/alfred" : ".data"));
  const webDist = path.resolve(
    e.WEB_DIST ?? path.join(import.meta.dirname, "..", "..", "web", "dist"),
  );

  return {
    env: e.NODE_ENV,
    port: e.PORT,
    host: e.HOST,
    publicUrl,
    dataDir,
    webDist,
    ollamaUrl: stripTrailingSlash(e.OLLAMA_URL),
    ollamaEmbedModel: e.OLLAMA_EMBED_MODEL,
    ollamaNumCtx: e.OLLAMA_NUM_CTX,
    defaultModel: e.DEFAULT_MODEL,
    searxngUrl: e.SEARXNG_URL ? stripTrailingSlash(e.SEARXNG_URL) : undefined,
    braveApiKey: e.BRAVE_API_KEY,
    tavilyApiKey: e.TAVILY_API_KEY,
    googleClientId: e.GOOGLE_CLIENT_ID,
    googleClientSecret: e.GOOGLE_CLIENT_SECRET,
    passwordHash: e.ALFRED_PASSWORD_HASH,
    setupCode: e.ALFRED_SETUP_CODE,
    trustProxy: e.TRUST_PROXY,
    uploadMaxBytes: Math.round(e.UPLOAD_MAX_MB * 1024 * 1024),
    fakeModel: e.ALFRED_FAKE_MODEL,
    fakeServices: e.ALFRED_FAKE_MODEL || e.ALFRED_FAKE_SERVICES,
    logLevel: e.LOG_LEVEL,
    secureCookies: publicUrl.startsWith("https://"),
  };
}
