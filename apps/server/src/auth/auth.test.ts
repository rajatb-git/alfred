import fs from "node:fs";
import type { AuthStatus } from "@alfred/shared";
import { describe, expect, it } from "vitest";
import { createHarness, json, TEST_PASSWORD } from "../testing/harness";
import { hashPassword, verifyPassword } from "./password";
import { setPassword } from "./password-store";
import { LOGIN_MAX_FAILURES } from "./routes";
import { setupCodePath } from "./setup-code";

describe("password hashing", () => {
  it("verifies the right password and rejects others", async () => {
    const hash = await hashPassword("hunter2hunter2");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("hunter2hunter2", hash)).toBe(true);
    expect(await verifyPassword("hunter3hunter3", hash)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
});

describe("auth routes", () => {
  it("rejects a wrong password with 401", async () => {
    const h = await createHarness();
    const res = await h.anonymous("/api/auth/login", json({ password: "nope" }));
    expect(res.status).toBe(401);
  });

  it("locks out after repeated failures", async () => {
    const h = await createHarness();
    const headers = { "content-type": "application/json", "x-forwarded-for": "10.9.9.9" };
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) {
      const res = await h.app.request("/api/auth/login", {
        method: "POST",
        headers,
        body: JSON.stringify({ password: "nope" }),
      });
      expect(res.status).toBe(401);
    }
    const blocked = await h.app.request("/api/auth/login", {
      method: "POST",
      headers,
      body: JSON.stringify({ password: TEST_PASSWORD }),
    });
    expect(blocked.status).toBe(429);
  });

  it("lets a new password in at once, after too many wrong ones", async () => {
    const h = await createHarness();
    const login = (password: string) => h.anonymous("/api/auth/login", json({ password }));
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) await login("wrong password");
    expect((await login(TEST_PASSWORD)).status).toBe(429);
    await setPassword(h.services, "another long password");
    expect((await login("another long password")).status).toBe(200);
  });

  it("guards Alfred and Mastra routes, and the cookie unlocks them", async () => {
    const h = await createHarness();
    expect((await h.anonymous("/api/models")).status).toBe(401);
    expect((await h.anonymous("/mastra/agents")).status).toBe(401);
    expect(h.cookie).toMatch(/^alfred_session=/);
    expect((await h.request("/mastra/agents")).status).toBe(200);
  });

  it("reports status and logs out", async () => {
    const h = await createHarness();
    const before = await (await h.request("/api/auth/status")).json();
    expect(before).toEqual({ authenticated: true, passwordSet: true });
    await h.request("/api/auth/logout", { method: "POST" });
    const after = await (await h.request("/api/auth/status")).json();
    expect(after.authenticated).toBe(false);
    expect((await h.request("/mastra/agents")).status).toBe(401);
  });

  it("asks for the setup code before anyone can choose the first password", async () => {
    const h = await createHarness({ fresh: true });
    const status = (await (await h.anonymous("/api/auth/status")).json()) as AuthStatus;
    expect(status).toMatchObject({ passwordSet: false, setupCodeFile: setupCodePath(h.dataDir) });
    const code = fs.readFileSync(setupCodePath(h.dataDir), "utf8").trim();
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(fs.statSync(setupCodePath(h.dataDir)).mode & 0o777).toBe(0o600);

    const without = await h.anonymous("/api/auth/setup", json({ password: "a-new-password" }));
    expect(without.status).toBe(403);
    expect((await without.json()).error).toContain("setup code");
    const wrong = await h.anonymous(
      "/api/auth/setup",
      json({ password: "a-new-password", setupCode: "AAAA-BBBB-CCCC" }),
    );
    expect(wrong.status).toBe(403);

    // Typed without dashes and in lower case, it still counts.
    const typed = code.replace(/-/g, "").toLowerCase();
    const done = await h.anonymous(
      "/api/auth/setup",
      json({ password: "a-new-password", setupCode: typed }),
    );
    expect(done.status).toBe(200);
    expect(done.headers.get("set-cookie")).toContain("alfred_session=");
    expect(fs.existsSync(setupCodePath(h.dataDir))).toBe(false);
    const after = (await (await h.anonymous("/api/auth/status")).json()) as AuthStatus;
    expect(after).toEqual({ authenticated: false, passwordSet: true });
    const again = await h.anonymous(
      "/api/auth/setup",
      json({ password: "x-other-password", setupCode: code }),
    );
    expect(again.status).toBe(409);
  });

  it("counts wrong setup codes like wrong passwords", async () => {
    const h = await createHarness({ fresh: true, env: { ALFRED_SETUP_CODE: "OPEN-SESAME" } });
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) {
      const res = await h.anonymous(
        "/api/auth/setup",
        json({ password: "a-new-password", setupCode: `guess-${i}` }),
      );
      expect(res.status).toBe(403);
    }
    const blocked = await h.anonymous(
      "/api/auth/setup",
      json({ password: "a-new-password", setupCode: "OPEN-SESAME" }),
    );
    expect(blocked.status).toBe(429);
  });

  it("only believes X-Forwarded-For behind a proxy it was told about", async () => {
    const guess = (h: Awaited<ReturnType<typeof createHarness>>, i: number) =>
      h.app.request("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": `203.0.113.${i}` },
        body: JSON.stringify({ password: "nope" }),
      });
    // A new made-up address with every guess doesn't get round the limit.
    const direct = await createHarness();
    const statuses = [];
    for (let i = 0; i <= LOGIN_MAX_FAILURES; i++) statuses.push((await guess(direct, i)).status);
    expect(statuses.at(-1)).toBe(429);

    // Behind a proxy, each client the proxy names is counted on its own.
    const proxied = await createHarness({ env: { TRUST_PROXY: "1" } });
    for (let i = 0; i <= LOGIN_MAX_FAILURES; i++)
      expect((await guess(proxied, i)).status).toBe(401);
  });

  it("refuses setup once a password exists", async () => {
    const h = await createHarness();
    const res = await h.anonymous("/api/auth/setup", json({ password: "another-password" }));
    expect(res.status).toBe(409);
  });

  it("redirects page loads under /auth to the login screen", async () => {
    const h = await createHarness();
    const res = await h.anonymous("/auth/google/callback?code=x");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("login=required");
  });

  it("changes the password and keeps the caller logged in", async () => {
    const h = await createHarness();
    const res = await h.request(
      "/api/auth/password",
      json({ current: TEST_PASSWORD, next: "a brand new password" }),
    );
    expect(res.status).toBe(200);
    const relogin = await h.anonymous(
      "/api/auth/login",
      json({ password: "a brand new password" }),
    );
    expect(relogin.status).toBe(200);
  });
});
