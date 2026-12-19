import { describe, expect, it } from "vitest";
import { createHarness, json, TEST_PASSWORD } from "../testing/harness";
import { hashPassword, verifyPassword } from "./password";
import { LOGIN_MAX_FAILURES } from "./routes";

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
