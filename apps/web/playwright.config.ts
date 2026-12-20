import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 4199);
/** The e2e server's fixed first-time setup code; the sign-in helper types it. */
const SETUP_CODE = "E2E-SETUP-CODE";
// A fresh data folder per run, so each run starts at the first-time password screen.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "alfred-e2e-"));
const serverDir = path.resolve(import.meta.dirname, "../server");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "off",
    ...devices["Desktop Chrome"],
  },
  webServer: {
    command: "pnpm exec tsx src/index.ts",
    cwd: serverDir,
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      PORT: String(PORT),
      HOST: "127.0.0.1",
      DATA_DIR: dataDir,
      WEB_DIST: path.resolve(import.meta.dirname, "dist"),
      ALFRED_FAKE_MODEL: "1",
      // The specs start on the fake model that sees and thinks, rather than the text one.
      DEFAULT_MODEL: "fake-model:latest",
      ALFRED_SETUP_CODE: SETUP_CODE,
      MASTRA_TELEMETRY_DISABLED: "1",
    },
  },
});
