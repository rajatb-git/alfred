import type { CheckupState } from "@alfred/shared";
import { afterEach, expect, it, vi } from "vitest";
import { setModelOverride } from "../models/registry";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { checkupRoutes } from "./routes";

afterEach(() => setModelOverride(null));

it("tries a model on pretend accounts in a process of its own, and keeps how it went", async () => {
  setModelOverride(() => scriptedModel(() => ({ text: "" })), [FAKE_MODEL_INFO]);
  const h = await createHarness({
    routes: [checkupRoutes],
    configure: (config) => {
      config.fakeModel = true;
    },
  });
  const state = async () => (await (await h.request("/api/checkup")).json()) as CheckupState;
  const start = (modelId: string) =>
    h.request("/api/checkup", json({ modelId, timezone: "America/Chicago" }));
  expect((await start("gone")).status).toBe(404);
  expect((await start(FAKE_MODEL_INFO.id)).status).toBe(200);
  expect((await start(FAKE_MODEL_INFO.id)).status).toBe(409);
  await vi.waitFor(async () => expect((await state()).running).toBeNull(), 50_000);
  const [report] = (await state()).reports;
  expect(report?.error).toBeUndefined();
  expect(report?.results).toHaveLength(report!.total);
  expect(report?.results.find(({ ask }) => ask === "Which bills are due soon?")).toBeDefined();
  // Only its own data was made up.
  expect((await h.services.db.execute("SELECT * FROM google_accounts")).rows).toEqual([]);
}, 60_000);
