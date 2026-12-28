import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addSubscription, setPushSend } from "../push/push";
import { createHarness } from "../testing/harness";
import { voiceKeyRoutes } from "../voice/routes";
import { lookForPhoneApp } from "./updates";

const HOUR = 60 * 60_000;
let sent: { title: string; body: string; url: string }[];
/** The newest version on GitHub, or null when it can't be reached. */
let newest: string | null;
const github = vi.fn(async (_url: string, _init?: RequestInit) => {
  if (!newest) throw new TypeError("fetch failed");
  return Response.json({ tag_name: newest });
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  sent = [];
  newest = "android-18";
  github.mockClear();
  vi.stubGlobal("fetch", github);
  setPushSend((async (_device: unknown, payload: string) => {
    sent.push(JSON.parse(payload));
    return { statusCode: 201, body: "", headers: {} };
  }) as never);
});

afterEach(() => {
  setPushSend(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function setup() {
  const h = await createHarness({ routes: [voiceKeyRoutes] });
  const { db } = h.services;
  const keys = { p256dh: "key", auth: "auth" };
  await addSubscription(db, { endpoint: "https://push.example.com/1", keys }, "Phone");
  const { key } = await (await h.request("/api/phone-key", { method: "POST" })).json();
  /** The app's connection check. */
  const check = (build?: number) =>
    h.anonymous("/api/voice/check", {
      headers: { authorization: `Bearer ${key}`, ...(build && { "x-app-build": String(build) }) },
    });
  const settings = async () => (await h.request("/api/phone-key")).json();
  const laterLook = async () => {
    vi.setSystemTime(Date.now() + 7 * HOUR);
    await lookForPhoneApp(db);
  };
  return { h, db, check, settings, laterLook };
}

describe("a newer version of the phone app", () => {
  it("is told of once, in Settings and to the app, until the phone has it", async () => {
    const { db, check, settings, laterLook } = await setup();
    expect((await check(17)).status).toBe(204);
    await lookForPhoneApp(db);
    expect(sent).toEqual([
      {
        title: "Version 1.18 of the phone app is ready",
        body: "You have 1.17. Open “Alfred on your phone” in Connections and press Get the app.",
        url: "/settings/connections",
        tag: "phone-app",
      },
    ]);
    expect((await settings()).newVersion).toBe("1.18");
    expect(await (await check(17)).json()).toEqual({ newVersion: "1.18" });
    await laterLook();
    expect(sent).toHaveLength(1);

    expect((await check(18)).status).toBe(204);
    expect((await settings()).newVersion).toBeNull();
    // 100 is newer than 18, though not by the alphabet.
    newest = "android-100";
    await laterLook();
    expect(sent.map(({ title }) => title)[1]).toBe("Version 1.100 of the phone app is ready");
  });

  it("isn't asked for without a phone, or more often than every six hours", async () => {
    const { h, db, check } = await setup();
    await lookForPhoneApp(db);
    expect(github).not.toHaveBeenCalled();
    await check(18);
    await lookForPhoneApp(db);
    vi.setSystemTime(Date.now() + 5 * HOUR);
    await lookForPhoneApp(db);
    expect(github).toHaveBeenCalledTimes(1);
    // Nothing goes along that says whose Alfred this is.
    expect(github.mock.calls[0]![0]).toBe(
      "https://api.github.com/repos/rajatb-git/alfred/releases/latest",
    );
    expect(github.mock.calls[0]![1]).toEqual({ signal: expect.any(AbortSignal) });
    await h.request("/api/phone-key", { method: "DELETE" });
    vi.setSystemTime(Date.now() + 5 * HOUR);
    await lookForPhoneApp(db);
    expect(github).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
  });

  it("changes nothing while GitHub can't be reached or answers something else", async () => {
    const { db, check, settings, laterLook } = await setup();
    await check(17);
    await lookForPhoneApp(db);
    for (newest of [null, "v2.0"]) {
      await laterLook();
      expect((await settings()).newVersion).toBe("1.18");
    }
    expect(sent).toHaveLength(1);
  });

  it("is told of to a phone with the first version, which doesn't say which it is", async () => {
    const { db, check } = await setup();
    await check();
    newest = "android-17";
    await lookForPhoneApp(db);
    expect((await check()).status).toBe(204);
    newest = "android-18";
    vi.setSystemTime(Date.now() + 7 * HOUR);
    await lookForPhoneApp(db);
    expect(sent).toHaveLength(1);
    expect(await (await check()).json()).toEqual({ newVersion: "1.18" });
  });
});
