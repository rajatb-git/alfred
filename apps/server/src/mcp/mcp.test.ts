import type { McpServerRecord, McpServerStatus } from "@alfred/shared";
import type { UIMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAlfredAgent } from "../agent/alfred";
import { chatRoutes } from "../chat/route";
import { setModelOverride } from "../models/registry";
import { createFakeHomeAssistant, type FakeHomeAssistant } from "../testing/fake-home-assistant";
import { createHarness, json } from "../testing/harness";
import {
  FAKE_MODEL_INFO,
  lastIsToolResult,
  scriptedModel,
  systemText,
} from "../testing/mock-model";
import { readChunks, toAssistantMessage, userMessage } from "../testing/stream";
import "../tools";
import { setMcpFetch } from "./http";
import { explainMcpError, mcpManager } from "./manager";
import { mcpRoutes } from "./routes";
import { homeAssistantUrl } from "./store";

const TOKEN = "ha-long-lived-token";
let home: FakeHomeAssistant;

beforeEach(() => {
  home = createFakeHomeAssistant({ token: TOKEN });
  setMcpFetch(home.fetch);
});

afterEach(async () => {
  setMcpFetch(null);
  setModelOverride(null);
  await mcpManager().closeAll();
});

async function setup() {
  return createHarness({
    agents: { alfred: createAlfredAgent() },
    routes: [mcpRoutes, chatRoutes],
  });
}

type Created = { server: McpServerRecord; status: McpServerStatus };

async function addHome(h: Awaited<ReturnType<typeof setup>>, token = TOKEN) {
  const res = await h.request(
    "/api/mcp/servers",
    json({ kind: "home-assistant", baseUrl: "http://homeassistant.local:8123/lovelace/0", token }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as Created;
}

describe("MCP servers", () => {
  it("builds Home Assistant's MCP address from what people paste", () => {
    expect(homeAssistantUrl("http://homeassistant.local:8123")).toBe(
      "http://homeassistant.local:8123/api/mcp",
    );
    expect(homeAssistantUrl(" http://192.168.1.20:8123/lovelace/0?edit=1 ")).toBe(
      "http://192.168.1.20:8123/api/mcp",
    );
    expect(homeAssistantUrl("https://ha.example.com/api/mcp")).toBe(
      "https://ha.example.com/api/mcp",
    );
    expect(() => homeAssistantUrl("homeassistant.local")).toThrow(/web address/);
    expect(() => homeAssistantUrl("ftp://ha.local")).toThrow(/http/);
  });

  it("saves Home Assistant with its token sealed, connects and lists its tools", async () => {
    const h = await setup();
    const { server, status } = await addHome(h);
    expect(server).toMatchObject({
      name: "Home",
      kind: "home-assistant",
      url: "http://homeassistant.local:8123/api/mcp",
      hasToken: true,
      enabled: true,
      approval: "ask-actions",
    });
    expect(status.ok).toBe(true);
    const names = status.tools.map((t) => t.name);
    expect(names).toContain("GetLiveContext");
    expect(names).toContain("HassTurnOn");
    expect(status.tools.find((t) => t.name === "HassTurnOn")?.rule).toBe("depends");
    expect(status.tools.find((t) => t.name === "HassSetPosition")?.rule).toBe("ask");
    expect(status.tools.find((t) => t.name === "GetLiveContext")?.rule).toBe("auto");

    const stored = await h.services.db.execute("SELECT token FROM mcp_servers");
    const sealed = String(stored.rows[0]?.token);
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain(TOKEN);
    const listed = await (await h.request("/api/mcp/servers")).json();
    expect(JSON.stringify(listed)).not.toContain(TOKEN);
  });

  it("explains a refused token, then works once the token is replaced", async () => {
    const h = await setup();
    const { server, status } = await addHome(h, "stale-token");
    expect(status.ok).toBe(false);
    expect(status.error).toMatch(/turned the token down/);

    const patched = await h.request(`/api/mcp/servers/${server.id}`, {
      ...json({ token: TOKEN }),
      method: "PATCH",
    });
    expect(patched.status).toBe(200);
    const retest = (await (
      await h.request(`/api/mcp/servers/${server.id}/test`, { method: "POST" })
    ).json()) as McpServerStatus;
    expect(retest.ok).toBe(true);
  });

  it("rejects a Home Assistant without a token or a bad address", async () => {
    const h = await setup();
    const noToken = await h.request(
      "/api/mcp/servers",
      json({ kind: "home-assistant", baseUrl: "http://ha.local:8123", token: "" }),
    );
    expect(noToken.status).toBe(400);
    expect((await noToken.json()).error).toMatch(/long-lived access token/);
    const badUrl = await h.request(
      "/api/mcp/servers",
      json({ kind: "generic", name: "Tools", url: "not a url" }),
    );
    expect(badUrl.status).toBe(400);
  });

  it("updates settings and removes a server", async () => {
    const h = await setup();
    const { server } = await addHome(h);
    const res = await h.request(`/api/mcp/servers/${server.id}`, {
      ...json({ name: "Fernhill", approval: "always", toolOverrides: { GetLiveContext: "auto" } }),
      method: "PATCH",
    });
    expect(await res.json()).toMatchObject({
      name: "Fernhill",
      approval: "always",
      toolOverrides: { GetLiveContext: "auto" },
    });
    expect((await h.request(`/api/mcp/servers/${server.id}`, { method: "DELETE" })).status).toBe(
      204,
    );
    expect(await (await h.request("/api/mcp/servers")).json()).toEqual([]);
  });

  it("turns reasons for failure into plain advice", () => {
    const ha = { url: "http://homeassistant.local:8123/api/mcp", kind: "home-assistant" as const };
    const refused = Object.assign(new Error("fetch failed"), {
      cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
    });
    expect(explainMcpError(refused, ha)).toMatch(/couldn't reach homeassistant.local:8123/);
    expect(explainMcpError(new Error("getaddrinfo ENOTFOUND x"), ha)).toMatch(/can't find/);
    expect(explainMcpError(new Error("HTTP 404 Not Found"), ha)).toMatch(/Model Context Protocol/);
  });
});

const chatWith = (serverId: string, messages: UIMessage[]) =>
  json({
    id: "thread-ha",
    messages,
    modelId: FAKE_MODEL_INFO.id,
    timezone: "Europe/London",
    toolsets: [`mcp:${serverId}`],
  });

type ToolPart = {
  type: string;
  state: string;
  approval?: Record<string, unknown>;
  output?: unknown;
};

describe("Home Assistant in a chat", () => {
  it("switches a light without asking", async () => {
    const h = await setup();
    const { server } = await addHome(h);
    let system = "";
    setModelOverride(
      scriptedModel((prompt) => {
        system = systemText(prompt);
        return lastIsToolResult(prompt)
          ? { text: "The lounge lamp is on." }
          : {
              toolCalls: [
                {
                  toolName: `${server.id}_HassTurnOn`,
                  input: { name: "Lounge Lamp", domain: ["light"] },
                },
              ],
            };
      }),
      [FAKE_MODEL_INFO],
    );
    const chunks = await readChunks(
      await h.request("/api/chat", chatWith(server.id, [userMessage("lounge lamp on")])),
    );
    expect(chunks.some((c) => c.type === "tool-approval-request")).toBe(false);
    expect(home.entity("light.lounge_lamp")?.state).toBe("on");
    expect(system).toContain(`${server.id}_*: the owner's Home Assistant, "Home"`);
    const message = await toAssistantMessage(chunks);
    const part = message.parts.find((p) => p.type === `tool-${server.id}_HassTurnOn`) as ToolPart;
    expect(part.state).toBe("output-available");
    expect(JSON.stringify(part.output)).toContain("action_done");
  });

  it("asks before unlocking the front door, and unlocks only once approved", async () => {
    const h = await setup();
    const { server } = await addHome(h);
    setModelOverride(
      scriptedModel((prompt) =>
        lastIsToolResult(prompt)
          ? { text: "The front door is unlocked." }
          : {
              toolCalls: [
                {
                  toolName: `${server.id}_HassTurnOff`,
                  input: { name: "Front Door", domain: ["lock"] },
                },
              ],
            },
      ),
      [FAKE_MODEL_INFO],
    );
    const user = userMessage("unlock the front door");
    const first = await readChunks(await h.request("/api/chat", chatWith(server.id, [user])));
    expect(first.some((c) => c.type === "tool-approval-request")).toBe(true);
    expect(home.entity("lock.front_door")?.state).toBe("locked");

    const assistant = await toAssistantMessage(first);
    const approved: UIMessage = {
      ...assistant,
      parts: assistant.parts.map((p) => {
        const part = p as unknown as ToolPart;
        return part.state === "approval-requested"
          ? { ...part, state: "approval-responded", approval: { ...part.approval, approved: true } }
          : p;
      }) as UIMessage["parts"],
    };
    await readChunks(await h.request("/api/chat", chatWith(server.id, [user, approved])));
    expect(home.entity("lock.front_door")?.state).toBe("unlocked");
    expect(home.calls.filter((c) => c.tool === "HassTurnOff")).toHaveLength(1);
  });

  it("tells Alfred when Home Assistant can't be reached, and still answers", async () => {
    const h = await setup();
    const { server } = await addHome(h);
    setMcpFetch(() =>
      Promise.reject(Object.assign(new Error("fetch failed"), { code: "ECONNREFUSED" })),
    );
    mcpManager().drop(server.id);
    let system = "";
    setModelOverride(
      scriptedModel((prompt) => {
        system = systemText(prompt);
        return { text: "Home Assistant isn't answering." };
      }),
      [FAKE_MODEL_INFO],
    );
    const res = await h.request("/api/chat", chatWith(server.id, [userMessage("is it warm?")]));
    expect(res.status).toBe(200);
    await readChunks(res);
    expect(system).toMatch(/Home is unreachable right now \(Alfred couldn't reach/);
  });

  it("leaves out servers that are switched off or not asked for", async () => {
    const h = await setup();
    const { server } = await addHome(h);
    await h.request(`/api/mcp/servers/${server.id}`, {
      ...json({ enabled: false }),
      method: "PATCH",
    });
    let tools: string[] = [];
    setModelOverride(
      scriptedModel((_prompt, options) => {
        tools = (options.tools ?? []).map((t) => t.name);
        return { text: "ok" };
      }),
      [FAKE_MODEL_INFO],
    );
    await readChunks(await h.request("/api/chat", chatWith(server.id, [userMessage("hi")])));
    expect(tools.some((t) => t.startsWith(server.id))).toBe(false);
  });
});
