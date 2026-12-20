import { afterEach, describe, expect, it, vi } from "vitest";
import { WebPushError } from "web-push";
import { createHarness, json } from "../testing/harness";
import { setPushSend } from "./push";
import { pushRoutes } from "./routes";

const subscription = (n: number) => ({
  endpoint: `https://push.example.com/send/${n}`,
  keys: { p256dh: `key-${n}`, auth: `auth-${n}` },
});

afterEach(() => setPushSend(null));

describe("push notifications", () => {
  it("keeps one signing key, seals its private half, and never shows it", async () => {
    const h = await createHarness({ routes: [pushRoutes] });
    const first = await (await h.request("/api/push")).json();
    const second = await (await h.request("/api/push")).json();
    expect(first.publicKey).toMatch(/^[\w-]{80,}$/);
    expect(second.publicKey).toBe(first.publicKey);
    expect(first.devices).toBe(0);
    const stored = await h.services.db.execute(
      "SELECT value FROM settings WHERE key = 'push.keys'",
    );
    expect(String(stored.rows[0]?.value)).toContain('"privateKey":"v1.');
  });

  it("sends to every device, forgets one that has gone, and says when none is left", async () => {
    const sent: string[] = [];
    setPushSend(
      vi.fn(async (sub, payload) => {
        if (sub.endpoint.endsWith("/2")) {
          throw new WebPushError("Gone", 410, {}, "", sub.endpoint);
        }
        sent.push(`${sub.endpoint} ${payload}`);
        return { statusCode: 201, body: "", headers: {} };
      }) as never,
    );
    const h = await createHarness({ routes: [pushRoutes] });
    expect(
      (await h.request("/api/push/subscriptions", json({ endpoint: "http://x" }))).status,
    ).toBe(400);
    await h.request("/api/push/subscriptions", json(subscription(1)));
    const added = await (await h.request("/api/push/subscriptions", json(subscription(2)))).json();
    expect(added.devices).toBe(2);

    const test = await (await h.request("/api/push/test", { method: "POST" })).json();
    expect(test).toEqual({ sent: 1 });
    expect(sent[0]).toContain('"body":"Notifications reach this device."');
    expect((await (await h.request("/api/push")).json()).devices).toBe(1);

    await h.request(
      "/api/push/subscriptions",
      json({ endpoint: subscription(1).endpoint }, "DELETE"),
    );
    const none = await h.request("/api/push/test", { method: "POST" });
    expect(none.status).toBe(400);
    expect((await none.json()).error).toMatch(/No device/);
  });
});
