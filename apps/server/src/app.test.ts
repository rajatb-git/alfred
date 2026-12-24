import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness";

describe("app", () => {
  it("answers health checks without a session", async () => {
    const h = await createHarness();
    const res = await h.anonymous("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, writing: 0 });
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

  it("asks for a separate browsing context only where browsers honour it", async () => {
    const lan = await createHarness({ env: { PUBLIC_URL: "http://192.168.1.20:3000" } });
    const plain = await lan.anonymous("/api/health");
    expect(plain.headers.get("cross-origin-opener-policy")).toBeNull();
    expect(plain.headers.get("x-content-type-options")).toBe("nosniff");

    const site = await createHarness({ env: { PUBLIC_URL: "https://alfred.example.com" } });
    const secure = await site.anonymous("/api/health");
    expect(secure.headers.get("cross-origin-opener-policy")).toBe("same-origin");
  });

  it("returns JSON 404 for unknown API routes", async () => {
    const h = await createHarness();
    const res = await h.request("/api/does-not-exist");
    expect(res.status).toBe(404);
  });
});
