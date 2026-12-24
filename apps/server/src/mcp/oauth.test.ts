import type { McpServerRecord, McpServerStatus } from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAlfredAgent } from "../agent/alfred";
import { chatRoutes } from "../chat/route";
import { setModelOverride } from "../models/registry";
import { createFakeMcpServer, type FakeMcpServer } from "../testing/fake-mcp-server";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, type ScriptStep, scriptedModel } from "../testing/mock-model";
import { readChunks, userMessage } from "../testing/stream";
import "../tools";
import { setMcpFetch } from "./http";
import { mcpManager } from "./manager";
import { mcpRoutes } from "./routes";

let broker: FakeMcpServer;

beforeEach(() => {
  broker = createFakeMcpServer({ oauth: true });
  setMcpFetch(broker.fetch);
});

afterEach(async () => {
  setMcpFetch(null);
  setModelOverride(null);
  await mcpManager().closeAll();
});

type Harness = Awaited<ReturnType<typeof setup>>;

async function setup() {
  return createHarness({
    agents: { alfred: createAlfredAgent() },
    routes: [mcpRoutes, chatRoutes],
  });
}

async function addBroker(h: Harness) {
  const res = await h.request(
    "/api/mcp/servers",
    json({ name: "Robinhood", url: "https://broker.test/mcp" }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as { server: McpServerRecord; status: McpServerStatus };
}

async function startSignIn(h: Harness, id: string) {
  const res = await h.request(`/api/mcp/servers/${id}/sign-in`, { method: "POST" });
  expect(res.status).toBe(200);
  return ((await res.json()) as { url: string }).url;
}

/** Goes through the server's sign-in page and back, as the owner's browser would. */
async function signIn(h: Harness, id: string) {
  const back = await h.request(broker.approve(await startSignIn(h, id)));
  expect(back.status).toBe(302);
  return back.headers.get("location");
}

const test = async (h: Harness, id: string) =>
  (await (
    await h.request(`/api/mcp/servers/${id}/test`, { method: "POST" })
  ).json()) as McpServerStatus;

describe("signing in to an MCP server", () => {
  it("asks for a sign-in, signs in through the server's page, then lists its tools", async () => {
    const h = await setup();
    const { server, status } = await addBroker(h);
    expect(status).toMatchObject({ ok: false, needsSignIn: true });
    expect(status.error).toMatch(/broker.test wants you to sign in/);

    const url = new URL(await startSignIn(h, server.id));
    expect(url.origin + url.pathname).toBe("https://broker.test/authorize");
    expect(url.searchParams.get("client_id")).toBe("client-1");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:4111/auth/mcp/callback");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("state")?.startsWith(`${server.id}.`)).toBe(true);
    expect(broker.oauth.registered[0]?.redirect_uris).toEqual([
      "http://localhost:4111/auth/mcp/callback",
    ]);

    const back = await h.request(broker.approve(url.href));
    expect(back.headers.get("location")).toBe("/settings/connections?signedIn=Robinhood");

    const after = await test(h, server.id);
    expect(after.ok).toBe(true);
    expect(after.tools.map((t) => t.name)).toEqual(["add_note", "list_notes", "record_buy"]);

    // Sealed at rest, and never sent to the browser.
    const stored = String(
      (await h.services.db.execute("SELECT oauth FROM mcp_servers")).rows[0]?.oauth,
    );
    expect(stored.startsWith("v1.")).toBe(true);
    expect(stored).not.toContain("access-1");
    const listed = JSON.stringify(await (await h.request("/api/mcp/servers")).json());
    expect(listed).not.toMatch(/access-1|refresh-1|client-1/);
  });

  it("refreshes the tokens when they run out, without asking the owner again", async () => {
    const h = await setup();
    const { server } = await addBroker(h);
    await signIn(h, server.id);
    broker.expireAccess();
    const status = await test(h, server.id);
    expect(status.ok).toBe(true);
    expect(broker.oauth.issued).toBe(2);
    expect(broker.oauth.registered).toHaveLength(1);
  });

  it("asks for a sign-in again when the server forgets Alfred", async () => {
    const h = await setup();
    const { server } = await addBroker(h);
    await signIn(h, server.id);
    broker.expireAccess();
    broker.oauth.refresh.clear();
    const status = await test(h, server.id);
    expect(status).toMatchObject({ ok: false, needsSignIn: true });
  });

  it("trades without asking when the owner turns approvals off", async () => {
    const h = await setup();
    const { server } = await addBroker(h);
    await signIn(h, server.id);
    await h.request(`/api/mcp/servers/${server.id}`, {
      ...json({ approval: "never" }),
      method: "PATCH",
    });
    const script: ScriptStep[] = [
      { toolCalls: [{ toolName: "use_tools", input: { groups: [server.name.toLowerCase()] } }] },
      { toolCalls: [{ toolName: `${server.id}_add_note`, input: { text: "Buy 1 VOO" } }] },
    ];
    setModelOverride(
      scriptedModel(() => script.shift() ?? { text: "Done." }),
      [FAKE_MODEL_INFO],
    );
    const chunks = await readChunks(
      await h.request(
        "/api/chat",
        json({
          id: "thread-broker",
          messages: [userMessage("buy one share of VOO")],
          modelId: FAKE_MODEL_INFO.id,
          timezone: "Europe/London",
          toolsets: [`mcp:${server.id}`],
        }),
      ),
    );
    expect(chunks.some((c) => c.type === "tool-approval-request")).toBe(false);
    expect(broker.notes).toContain("Buy 1 VOO");
  });

  it("turns away a sign-in that was cancelled, replayed or isn't Alfred's", async () => {
    const h = await setup();
    const { server } = await addBroker(h);
    /** What Settings would show after the browser comes back. */
    const location = async (path: string) => {
      const back = new URL((await h.request(path)).headers.get("location") ?? "", "http://x");
      return back.searchParams.get("error") ?? `signedIn=${back.searchParams.get("signedIn")}`;
    };

    const url = new URL(await startSignIn(h, server.id));
    const state = url.searchParams.get("state") ?? "";
    expect(await location(`/auth/mcp/callback?error=access_denied&state=${state}`)).toMatch(
      /Robinhood: Signing in was cancelled/,
    );
    expect(await location(`/auth/mcp/callback?code=x&state=${server.id}.wrong`)).toMatch(
      /Sign in to Robinhood again/,
    );
    expect(await location("/auth/mcp/callback?code=x&state=mcp_nobody.x")).toMatch(
      /isn't for a saved server/,
    );

    const back = broker.approve(url.href);
    expect(await location(back)).toMatch(/signedIn=Robinhood/);
    // The same answer a second time is refused.
    expect(await location(back)).toMatch(/Sign in to Robinhood again/);
  });

  it("comes back to localhost when Alfred is open there, as Robinhood requires", async () => {
    const h = await createHarness({
      routes: [mcpRoutes],
      configure: (config) => {
        config.publicUrl = "https://alfred.example.com";
      },
    });
    const { server } = await addBroker(h);
    const redirectFrom = async (host: string) => {
      const res = await h.request(`/api/mcp/servers/${server.id}/sign-in`, {
        method: "POST",
        headers: { host },
      });
      return new URL(((await res.json()) as { url: string }).url).searchParams.get("redirect_uri");
    };
    expect(await redirectFrom("alfred.example.com")).toBe(
      "https://alfred.example.com/auth/mcp/callback",
    );
    expect(await redirectFrom("localhost:4111")).toBe("http://localhost:4111/auth/mcp/callback");
  });

  it("forgets the sign-in when the address changes", async () => {
    const h = await setup();
    const { server } = await addBroker(h);
    await signIn(h, server.id);
    await h.request(`/api/mcp/servers/${server.id}`, {
      ...json({ name: "Robinhood trading" }),
      method: "PATCH",
    });
    expect((await test(h, server.id)).ok).toBe(true);
    await h.request(`/api/mcp/servers/${server.id}`, {
      ...json({ url: "https://elsewhere.test/mcp" }),
      method: "PATCH",
    });
    const stored = await h.services.db.execute("SELECT oauth FROM mcp_servers");
    expect(stored.rows[0]?.oauth).toBeNull();
  });
});
