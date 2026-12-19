import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness";

describe("app", () => {
  it("answers health checks without a session", async () => {
    const h = await createHarness();
    const res = await h.anonymous("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });

  it("serves index.html for client-side routes when the web build exists", async () => {
    const h = await createHarness({
      configure: (config) => {
        fs.mkdirSync(config.webDist, { recursive: true });
        fs.writeFileSync(path.join(config.webDist, "index.html"), "<html>alfred</html>");
      },
    });
    const res = await h.anonymous("/settings/accounts");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("alfred");
  });

  it("returns JSON 404 for unknown API routes", async () => {
    const h = await createHarness();
    const res = await h.request("/api/does-not-exist");
    expect(res.status).toBe(404);
  });
});
