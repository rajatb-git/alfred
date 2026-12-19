import type { AboutInfo, SignedInDevice } from "@alfred/shared";
import { describe, expect, it } from "vitest";
import { createHarness, json, TEST_PASSWORD } from "../testing/harness";
import { sessionRoutes } from "./session-routes";
import { describeDevice } from "./sessions";

const harness = () => createHarness({ routes: [sessionRoutes] });

const FIREFOX_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:133.0) Gecko/20100101 Firefox/133.0";
const SAFARI_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const EDGE_WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const CHROME_ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

describe("describeDevice", () => {
  it("names the browser and the system it runs on", () => {
    expect(describeDevice(FIREFOX_MAC)).toBe("Firefox on Mac");
    expect(describeDevice(SAFARI_IPHONE)).toBe("Safari on iPhone");
    expect(describeDevice(EDGE_WINDOWS)).toBe("Edge on Windows");
    expect(describeDevice(CHROME_ANDROID)).toBe("Chrome on Android");
  });

  it("falls back when the browser doesn't say", () => {
    expect(describeDevice(undefined)).toBe("Unknown browser");
    expect(describeDevice("")).toBe("Unknown browser");
    expect(describeDevice("curl/8.5.0")).toBe("A script");
  });
});

/** Signs in again from another browser, and returns that browser's cookie. */
async function signInAs(h: Awaited<ReturnType<typeof harness>>, userAgent: string) {
  const res = await h.anonymous("/api/auth/login", {
    ...json({ password: TEST_PASSWORD }),
    headers: { "content-type": "application/json", "user-agent": userAgent },
  });
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

describe("signed-in devices", () => {
  it("lists every signed-in browser, this one first", async () => {
    const h = await harness();
    await signInAs(h, SAFARI_IPHONE);
    const res = await h.request("/api/sessions");
    expect(res.status).toBe(200);
    const devices = (await res.json()) as SignedInDevice[];
    expect(devices).toHaveLength(2);
    expect(devices[0]?.current).toBe(true);
    expect(devices[1]).toMatchObject({ current: false, device: "Safari on iPhone" });
    expect(devices[1]?.id).toMatch(/^[\w-]{16}$/);
    expect(Date.parse(devices[1]?.lastSeenAt ?? "")).not.toBeNaN();
  });

  it("signs one browser out, which then can't use Alfred", async () => {
    const h = await harness();
    const phone = await signInAs(h, SAFARI_IPHONE);
    const devices = (await (await h.request("/api/sessions")).json()) as SignedInDevice[];
    const target = devices.find((d) => !d.current);
    const res = await h.request(`/api/sessions/${target?.id}`, { method: "DELETE" });
    expect(res.status).toBe(204);
    const fromPhone = await h.app.request("/api/sessions", { headers: { cookie: phone } });
    expect(fromPhone.status).toBe(401);
    const again = await h.request(`/api/sessions/${target?.id}`, { method: "DELETE" });
    expect(again.status).toBe(404);
  });

  it("signs out everywhere else and keeps this browser in", async () => {
    const h = await harness();
    const phone = await signInAs(h, SAFARI_IPHONE);
    await signInAs(h, EDGE_WINDOWS);
    const res = await h.request("/api/sessions/sign-out-others", { method: "POST" });
    expect(await res.json()).toEqual({ signedOut: 2 });
    expect((await h.app.request("/api/sessions", { headers: { cookie: phone } })).status).toBe(401);
    expect((await h.request("/api/sessions")).status).toBe(200);
  });

  it("needs a signed-in browser", async () => {
    const h = await harness();
    expect((await h.anonymous("/api/sessions")).status).toBe(401);
    expect((await h.anonymous("/api/sessions/sign-out-others", { method: "POST" })).status).toBe(
      401,
    );
  });
});

describe("about", () => {
  it("says which version runs, where its data lives and whether the password is fixed", async () => {
    const h = await harness();
    const about = (await (await h.request("/api/about")).json()) as AboutInfo;
    expect(about.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(about.dataDir).toBe(h.dataDir);
    expect(about.passwordInSettingsFile).toBe(false);
    expect(about.search.provider).toBeTruthy();
    expect((await h.anonymous("/api/about")).status).toBe(401);
  });
});
