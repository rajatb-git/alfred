import { type ChildProcess, fork } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CheckupReport, CheckupResult, CheckupState } from "@alfred/shared";
import { z } from "zod";
import { safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import { findModel } from "../models/registry";
import type { Services } from "../services";
import { getSetting, SETTING, setSetting } from "../settings/store";

const startSchema = z.object({ modelId: z.string().min(1), timezone: z.string().max(80) });

let running: { report: CheckupReport; child: ChildProcess } | undefined;

const state = async (s: Services): Promise<CheckupState> => ({
  running: running?.report ?? null,
  reports: (await getSetting<CheckupReport[]>(s.db, SETTING.checkup)) ?? [],
});

function start(s: Services, modelId: string, timezone: string): void {
  const { config } = s;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "alfred-checkup-"));
  // Built, everything is in one folder.
  const isBuilt = !import.meta.url.endsWith(".ts");
  const file = fileURLToPath(new URL(isBuilt ? "./checkup.js" : "./run.ts", import.meta.url));
  const child = fork(file, {
    stdio: ["ignore", "ignore", "pipe", "ipc"],
    execArgv: isBuilt ? [] : ["--import", "tsx"],
    // Only what it needs, so it has none of Alfred's own keys.
    env: {
      PATH: process.env.PATH,
      DATA_DIR: dataDir,
      OLLAMA_URL: config.ollamaUrl,
      OLLAMA_NUM_CTX: String(config.ollamaNumCtx),
      DEFAULT_MODEL: modelId,
      FAKE_TIMEZONE: timezone,
      ...(config.fakeModel ? { ALFRED_FAKE_MODEL: "1" } : {}),
    },
  });
  const report: CheckupReport = {
    modelId,
    startedAt: new Date().toISOString(),
    total: 0,
    results: [],
  };
  running = { report, child };
  child.on("message", ({ total, result }: { total?: number; result?: CheckupResult }) => {
    if (total) report.total = total;
    if (result) report.results.push(result);
  });
  let complaints = "";
  child.stderr?.on("data", (data) => {
    complaints = `${complaints}${data}`.slice(-2000);
  });
  child.on("error", (error) => console.error("[alfred] couldn't start the check-up:", error));
  child.on("close", async (code) => {
    running = undefined;
    if (code) console.error("[alfred] the check-up ended early:", complaints);
    fs.rmSync(dataDir, { recursive: true, force: true });
    report.finishedAt = new Date().toISOString();
    if (!report.total || report.results.length < report.total) {
      report.error = "It stopped before the end.";
    }
    // One that was stopped at the start says nothing.
    if (!report.results.length) return;
    const { reports } = await state(s);
    const others = reports.filter((other) => other.modelId !== modelId);
    await setSetting(s.db, SETTING.checkup, [report, ...others].slice(0, 5));
  });
}

export const checkupRoutes: ProtectedRoutes = (app, s) => {
  app.get("/api/checkup", async (c) => c.json(await state(s)));

  app.post("/api/checkup", async (c) => {
    const parsed = startSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Pick a model." }, 400);
    if (running) return c.json({ error: "A check-up is already running." }, 409);
    const { modelId, timezone } = parsed.data;
    if (!(await findModel(modelId))) return c.json({ error: "That model isn't in Ollama." }, 404);
    start(s, modelId, safeTimezone(timezone));
    return c.json(await state(s));
  });

  app.delete("/api/checkup", async (c) => {
    running?.child.kill();
    return c.json(await state(s));
  });
};
