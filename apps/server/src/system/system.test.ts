import type { SystemLive, SystemStatus } from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../db/client";
import { setModelOverride } from "../models/registry";
import { createHarness } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { createThread } from "../threads/store";
import { systemRoutes } from "./routes";

afterEach(() => setModelOverride(null));

describe("/api/system", () => {
  it("shows the container, the data folder and what's connected", async () => {
    setModelOverride(
      scriptedModel(() => ({ text: "" })),
      [FAKE_MODEL_INFO],
    );
    const { request, services } = await createHarness({ routes: [systemRoutes] });
    await createThread(services.db, { title: "One" });
    await run(
      services.db,
      "INSERT INTO uploads (id, name, mime, size, kind, created_at) VALUES ('u1', 'a.png', 'image/png', 2048, 'image', '2026-12-20')",
    );

    const status = (await (await request("/api/system")).json()) as SystemStatus;
    expect(status.cpu.cores).toBeGreaterThan(0);
    expect(status.cpu.percent).toBeGreaterThanOrEqual(0);
    expect(status.cpu.percent).toBeLessThanOrEqual(100);
    expect(status.memory.used).toBeLessThanOrEqual(status.memory.total);
    expect(status.disk?.total).toBeGreaterThan(0);
    expect(status.data).toMatchObject({ chats: 1, uploads: 2048, uploadCount: 1, memories: 0 });
    expect(status.ollama).toEqual({ reachable: false, loaded: [] });
    expect(status.connections).toEqual({
      googleAccounts: 0,
      mcpServers: 0,
      homeAssistant: false,
      proxmox: false,
      broker: null,
      pushDevices: 0,
      schedules: 0,
    });
    expect(status.host.alfredUptime).toBeGreaterThanOrEqual(0);
  });

  it("answers the light half for the debug panel", async () => {
    setModelOverride(
      scriptedModel(() => ({ text: "" })),
      [FAKE_MODEL_INFO],
    );
    const { request } = await createHarness({ routes: [systemRoutes] });
    const live = (await (await request("/api/system/live")).json()) as SystemLive;
    expect(Object.keys(live).sort()).toEqual(["alfred", "cpu", "memory", "ollama"]);
    expect(live.alfred.memory).toBeGreaterThan(0);
  });
});
