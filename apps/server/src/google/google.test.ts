import type { GoogleAccountRecord, GoogleStatus } from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addSubscription, setPushSend } from "../push/push";
import { createFakeGoogle, type FakeGoogle } from "../testing/fake-google";
import { createHarness, type Harness, json } from "../testing/harness";
import { resolveAccount } from "./accounts";
import { clearAccessTokens, getGoogleClient } from "./client";
import { setGoogleFetch } from "./http";
import { GoogleReconnectError, redirectProblem } from "./oauth";
import { googleRoutes } from "./routes";

const GOOGLE_ENV = {
  GOOGLE_CLIENT_ID: "client-123.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "shh",
  PUBLIC_URL: "https://alfred.example.com",
};

let google: FakeGoogle;

beforeEach(() => {
  google = createFakeGoogle();
  setGoogleFetch(google.fetcher);
  clearAccessTokens();
});

afterEach(() => setGoogleFetch(null));

async function setup(env: Record<string, string> = GOOGLE_ENV) {
  return createHarness({ env, routes: [googleRoutes] });
}

/** Runs the whole connect flow for the account the fake Google signs in as. */
async function connect(h: Harness, email = "owner@example.com") {
  google.signIn.email = email;
  const { url } = await (await h.request("/api/google/connect")).json();
  const state = new URL(url).searchParams.get("state")!;
  return h.request(`/auth/google/callback?code=good-code&state=${state}`);
}

describe("Google accounts", () => {
  it("knows when Google won't redirect to Alfred's address", async () => {
    expect(redirectProblem("http://192.168.1.50:4111")).toBe("ip");
    expect(redirectProblem("http://localhost:4111")).toBeNull();
    expect(redirectProblem("http://127.0.0.1:4111")).toBeNull();
    expect(redirectProblem("https://alfred.example.com")).toBeNull();
    expect(redirectProblem("http://alfred.example.com")).toBe("http");
    expect(redirectProblem("https://alfred.lan")).toBe("private-name");
    expect(redirectProblem("http://alfred:4111")).toBe("private-name");

    const h = await setup({ ...GOOGLE_ENV, PUBLIC_URL: "http://192.168.1.50:4111" });
    const status = (await (await h.request("/api/google/status")).json()) as GoogleStatus;
    expect(status).toMatchObject({
      configured: true,
      lanWarning: true,
      redirectProblem: "ip",
      redirectUri: "http://192.168.1.50:4111/auth/google/callback",
    });
  });

  it("sends Google back to localhost when a LAN setup is reached through an SSH tunnel", async () => {
    const h = await setup({ ...GOOGLE_ENV, PUBLIC_URL: "http://192.168.1.50:4111", PORT: "4111" });
    const viaLan = (await (
      await h.request("/api/google/status", { headers: { host: "192.168.1.50:4111" } })
    ).json()) as GoogleStatus;
    expect(viaLan).toMatchObject({
      viaTunnel: false,
      redirectUri: "http://192.168.1.50:4111/auth/google/callback",
      tunnelRedirectUri: "http://localhost:4111/auth/google/callback",
    });

    const tunnel = { headers: { host: "localhost:4111" } };
    const viaTunnel = (await (
      await h.request("/api/google/status", tunnel)
    ).json()) as GoogleStatus;
    expect(viaTunnel).toMatchObject({
      viaTunnel: true,
      lanWarning: true,
      redirectUri: "http://localhost:4111/auth/google/callback",
    });
    const { url } = await (await h.request("/api/google/connect", tunnel)).json();
    expect(new URL(url).searchParams.get("redirect_uri")).toBe(
      "http://localhost:4111/auth/google/callback",
    );

    // A domain Google accepts always wins, whatever address the browser used.
    const domain = await setup();
    const status = (await (
      await domain.request("/api/google/status", tunnel)
    ).json()) as GoogleStatus;
    expect(status.redirectUri).toBe("https://alfred.example.com/auth/google/callback");
  });

  it("refuses to start without a client ID", async () => {
    const h = await setup({});
    const res = await h.request("/api/google/connect");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("GOOGLE_CLIENT_ID");
  });

  it("builds a PKCE consent link with the least scopes", async () => {
    const h = await setup();
    const { url } = await (await h.request("/api/google/connect")).json();
    const params = new URL(url).searchParams;
    expect(params.get("client_id")).toBe(GOOGLE_ENV.GOOGLE_CLIENT_ID);
    expect(params.get("redirect_uri")).toBe("https://alfred.example.com/auth/google/callback");
    expect(params.get("code_challenge_method")).toBe("S256");
    expect(params.get("access_type")).toBe("offline");
    expect(params.get("scope")?.split(" ")).toEqual(
      expect.arrayContaining([
        "https://www.googleapis.com/auth/gmail.modify",
        "https://www.googleapis.com/auth/calendar.events",
      ]),
    );
    expect(params.get("scope")).not.toContain("https://mail.google.com/");
  });

  it("connects an account, sealing its refresh token", async () => {
    const h = await setup();
    const res = await connect(h);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/settings/accounts?connected=owner%40example.com");

    const accounts = (await (
      await h.request("/api/google/accounts")
    ).json()) as GoogleAccountRecord[];
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      email: "owner@example.com",
      isDefault: true,
      status: "ok",
    });
    expect(JSON.stringify(accounts)).not.toContain("refresh-");

    const raw = await h.services.db.execute("SELECT refresh_token FROM google_accounts");
    const stored = String(raw.rows[0]!.refresh_token);
    expect(stored.startsWith("v1.")).toBe(true);
    expect(stored).not.toContain("refresh-owner");
  });

  it("uses each sign-in link once and only while it's fresh", async () => {
    const h = await setup();
    const { url } = await (await h.request("/api/google/connect")).json();
    const state = new URL(url).searchParams.get("state")!;
    const bad = await h.request("/auth/google/callback?code=good-code&state=forged");
    expect(bad.headers.get("location")).toContain("error=");
    expect(
      (await h.request(`/auth/google/callback?code=good-code&state=${state}`)).headers.get(
        "location",
      ),
    ).toContain("connected=");
    const reused = await h.request(`/auth/google/callback?code=good-code&state=${state}`);
    expect(reused.headers.get("location")).toContain("expired");
  });

  it("only finishes for the signed-in owner", async () => {
    const h = await setup();
    const res = await h.anonymous("/auth/google/callback?code=good-code&state=x");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/?login=required");
  });

  it("reports a cancelled consent screen", async () => {
    const h = await setup();
    const res = await h.request("/auth/google/callback?error=access_denied&state=x");
    expect(decodeURIComponent(res.headers.get("location")!)).toContain("cancelled");
  });

  it("updates an account that connects again instead of adding it twice", async () => {
    const h = await setup();
    await connect(h);
    google.signIn.refreshToken = false;
    await connect(h);
    const accounts = (await (
      await h.request("/api/google/accounts")
    ).json()) as GoogleAccountRecord[];
    expect(accounts).toHaveLength(1);
    const client = await getGoogleClient();
    google.on("GET", /\/gmail\/v1\/users\/me\/profile$/, ({ email }) => ({ emailAddress: email }));
    expect(
      await client.request("GET", "https://gmail.googleapis.com/gmail/v1/users/me/profile"),
    ).toEqual({ emailAddress: "owner@example.com" });
  });

  it("marks an account whose access Google withdrew", async () => {
    const h = await setup();
    await connect(h);
    google.revoke("owner@example.com");
    const client = await getGoogleClient();
    await expect(
      client.request("GET", "https://gmail.googleapis.com/gmail/v1/users/me/profile"),
    ).rejects.toBeInstanceOf(GoogleReconnectError);
    const [account] = (await (
      await h.request("/api/google/accounts")
    ).json()) as GoogleAccountRecord[];
    expect(account!.status).toBe("needs_reconnect");
  });

  it("says once that an account needs signing in to again, as its mail is no longer read", async () => {
    const h = await setup();
    await connect(h);
    await addSubscription(
      h.services.db,
      { endpoint: "https://push.example.com/1", keys: { p256dh: "k", auth: "a" } },
      "Phone",
    );
    const pushed: string[] = [];
    setPushSend((async (_sub: unknown, payload: string) => {
      pushed.push(JSON.parse(payload).title);
      return { statusCode: 201, body: "", headers: {} };
    }) as never);
    google.revoke("owner@example.com");
    const client = await getGoogleClient();
    const look = () =>
      client.request("GET", "https://gmail.googleapis.com/gmail/v1/users/me/profile");
    await expect(look()).rejects.toThrow();
    await expect(look()).rejects.toThrow();
    setPushSend(null);
    expect(pushed).toEqual(["Google needs you to sign in again"]);
  });

  it("uses the only account whatever name Alfred guesses", async () => {
    const h = await setup();
    await connect(h, "me@work.example");
    expect((await resolveAccount(h.services.db, "primary")).email).toBe("me@work.example");
  });

  it("finds accounts by label, email or name, and explains a miss", async () => {
    const h = await setup();
    await connect(h, "me@work.example");
    await connect(h, "me@home.example");
    const [work, home] = (await (
      await h.request("/api/google/accounts")
    ).json()) as GoogleAccountRecord[];
    await h.request(`/api/google/accounts/${home!.id}`, json({ label: "Personal" }, "PATCH"));

    expect((await resolveAccount(h.services.db)).email).toBe(work!.email);
    expect((await resolveAccount(h.services.db, "personal")).email).toBe("me@home.example");
    expect((await resolveAccount(h.services.db, "ME@WORK.EXAMPLE")).id).toBe(work!.id);
    await expect(resolveAccount(h.services.db, "school")).rejects.toThrow(
      'no connected account called "school". Connected: me@work.example, Personal (me@home.example)',
    );
  });

  it("moves the default and revokes a disconnected account", async () => {
    const h = await setup();
    await connect(h, "me@work.example");
    await connect(h, "me@home.example");
    const [work, home] = (await (
      await h.request("/api/google/accounts")
    ).json()) as GoogleAccountRecord[];

    const patched = await h.request(
      `/api/google/accounts/${home!.id}`,
      json({ isDefault: true }, "PATCH"),
    );
    expect((await patched.json()).isDefault).toBe(true);
    expect((await resolveAccount(h.services.db)).email).toBe("me@home.example");

    expect((await h.request(`/api/google/accounts/${home!.id}`, { method: "DELETE" })).status).toBe(
      204,
    );
    expect(google.revoked.has("refresh-me@home.example")).toBe(true);
    const left = (await (await h.request("/api/google/accounts")).json()) as GoogleAccountRecord[];
    expect(left).toEqual([expect.objectContaining({ id: work!.id, isDefault: true })]);
    expect((await h.request("/api/google/accounts/nope", { method: "DELETE" })).status).toBe(404);
  });
});
