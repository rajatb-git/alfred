import type { McpServerRecord, McpServerStatus } from "@alfred/shared";
import type { UIMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAlfredAgent } from "../agent/alfred";
import { chatRoutes } from "../chat/route";
import { setModelOverride } from "../models/registry";
import { createFakeMcpServer, type FakeMcpServer } from "../testing/fake-mcp-server";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, type ScriptStep, scriptedModel, systemText } from "../testing/mock-model";
import { readChunks, toAssistantMessage, userMessage } from "../testing/stream";
import "../tools";
import { setMcpFetch } from "./http";
import { explainMcpError, mcpManager } from "./manager";
import { mcpRoutes } from "./routes";
import { runManyTool } from "./run-many";

const TOKEN = "notebook-token";
let notebook: FakeMcpServer;

beforeEach(() => {
  notebook = createFakeMcpServer({ token: TOKEN });
  setMcpFetch(notebook.fetch);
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

async function addNotebook(h: Awaited<ReturnType<typeof setup>>, token = TOKEN) {
  const res = await h.request(
    "/api/mcp/servers",
    json({ name: "Notebook", url: "http://notes.local:8000/mcp", token }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as Created;
}

describe("MCP servers", () => {
  it("saves a server with its token sealed, connects and lists its tools", async () => {
    const h = await setup();
    const { server, status } = await addNotebook(h);
    expect(server).toMatchObject({
      name: "Notebook",
      url: "http://notes.local:8000/mcp",
      hasToken: true,
      enabled: true,
      approval: "ask-actions",
    });
    expect(status.ok).toBe(true);
    expect(status.tools.map((t) => [t.name, t.rule])).toEqual([
      ["add_note", "ask"],
      ["list_notes", "auto"],
      ["record_buy", "ask"],
    ]);

    const stored = await h.services.db.execute("SELECT token FROM mcp_servers");
    const sealed = String(stored.rows[0]?.token);
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain(TOKEN);
    const listed = await (await h.request("/api/mcp/servers")).json();
    expect(JSON.stringify(listed)).not.toContain(TOKEN);
  });

  it("explains a refused token, then works once the token is replaced", async () => {
    const h = await setup();
    const { server, status } = await addNotebook(h, "stale-token");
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

  it("rejects a server without a name or with a bad address", async () => {
    const h = await setup();
    const noName = await h.request("/api/mcp/servers", json({ name: "", url: "http://x.local" }));
    expect(noName.status).toBe(400);
    const badUrl = await h.request("/api/mcp/servers", json({ name: "Tools", url: "not a url" }));
    expect(badUrl.status).toBe(400);
  });

  it("updates settings and removes a server", async () => {
    const h = await setup();
    const { server } = await addNotebook(h);
    const res = await h.request(`/api/mcp/servers/${server.id}`, {
      ...json({ name: "Notes", approval: "always", toolOverrides: { list_notes: "auto" } }),
      method: "PATCH",
    });
    expect(await res.json()).toMatchObject({
      name: "Notes",
      approval: "always",
      toolOverrides: { list_notes: "auto" },
    });
    expect((await h.request(`/api/mcp/servers/${server.id}`, { method: "DELETE" })).status).toBe(
      204,
    );
    expect(await (await h.request("/api/mcp/servers")).json()).toEqual([]);
  });

  it("turns reasons for failure into plain advice", () => {
    const server = { url: "http://notes.local:8000/mcp", hasToken: true };
    const refused = Object.assign(new Error("fetch failed"), {
      cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
    });
    expect(explainMcpError(refused, server)).toMatch(/couldn't reach notes.local:8000/);
    expect(explainMcpError(new Error("getaddrinfo ENOTFOUND x"), server)).toMatch(/can't find/);
    expect(explainMcpError(new Error("HTTP 404 Not Found"), server)).toMatch(/Nothing answers MCP/);
  });
});

const chatWith = (serverId: string, messages: UIMessage[]) =>
  json({
    id: "thread-mcp",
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

describe("MCP tools in a chat", () => {
  it("runs a read straight away", async () => {
    const h = await setup();
    const { server } = await addNotebook(h);
    const seen: { system: string; tools: string; last: string }[] = [];
    const script: ScriptStep[] = [
      { toolCalls: [{ toolName: "use_tools", input: { groups: ["notebook"] } }] },
      { toolCalls: [{ toolName: `${server.id}_list_notes`, input: {} }] },
    ];
    setModelOverride(
      scriptedModel((prompt, options) => {
        seen.push({
          system: systemText(prompt),
          tools: JSON.stringify(options.tools),
          last: JSON.stringify(prompt.at(-1)),
        });
        return script.shift() ?? { text: "You have two notes." };
      }),
      [FAKE_MODEL_INFO],
    );
    const chunks = await readChunks(
      await h.request("/api/chat", chatWith(server.id, [userMessage("what notes do I have")])),
    );
    expect(chunks.some((c) => c.type === "tool-approval-request")).toBe(false);
    expect(seen[0]!.tools).toContain("- notebook: list_notes, add_note");
    // The server's own instructions reach Alfred once it's loaded, as MCP has no other way.
    expect(seen[0]!.system).not.toContain("Notes are short reminders.");
    expect(seen[1]!.last).toContain("Notes are short reminders. Read them back word for word.");
    const message = await toAssistantMessage(chunks);
    const part = message.parts.find((p) => p.type === `tool-${server.id}_list_notes`) as ToolPart;
    expect(part.state).toBe("output-available");
    expect(JSON.stringify(part.output)).toContain("Buy stamps");
  });

  it("asks before an action, and runs it only once approved", async () => {
    const h = await setup();
    const { server } = await addNotebook(h);
    const script: ScriptStep[] = [
      { toolCalls: [{ toolName: "use_tools", input: { groups: ["notebook"] } }] },
      { toolCalls: [{ toolName: `${server.id}_add_note`, input: { text: "Book the MOT" } }] },
    ];
    setModelOverride(
      scriptedModel(() => script.shift() ?? { text: "Added." }),
      [FAKE_MODEL_INFO],
    );
    const user = userMessage("note down the MOT");
    const first = await readChunks(await h.request("/api/chat", chatWith(server.id, [user])));
    expect(first.some((c) => c.type === "tool-approval-request")).toBe(true);
    expect(notebook.notes).not.toContain("Book the MOT");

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
    expect(notebook.notes).toContain("Book the MOT");
    expect(notebook.calls.filter((c) => c.tool === "add_note")).toHaveLength(1);
  });

  it("asks about several actions in turn, and shows each result as soon as it's in", async () => {
    const h = await setup();
    const { server } = await addNotebook(h);
    const add = (text: string) => ({ toolName: `${server.id}_add_note`, input: { text } });
    const script: ScriptStep[] = [
      { toolCalls: [{ toolName: "use_tools", input: { groups: ["notebook"] } }] },
      { toolCalls: [add("one"), add("two"), add("three")] },
    ];
    setModelOverride(
      scriptedModel(() => script.shift() ?? { text: "Added." }),
      [FAKE_MODEL_INFO],
    );
    const user = userMessage("add three notes");
    let message = await toAssistantMessage(
      await readChunks(await h.request("/api/chat", chatWith(server.id, [user]))),
    );
    const parts = () =>
      (message.parts as unknown as ToolPart[]).filter((p) => p.type.endsWith("add_note"));
    const states = () => parts().map((part) => part.state);
    const answer = async (approved: boolean) => {
      const answered = message.parts.map((p) => {
        const part = p as unknown as ToolPart;
        return part.state === "approval-requested"
          ? { ...part, state: "approval-responded", approval: { ...part.approval, approved } }
          : p;
      }) as UIMessage["parts"];
      const sent = { ...message, parts: answered };
      const res = await h.request("/api/chat", chatWith(server.id, [user, sent]));
      message = await toAssistantMessage(await readChunks(res), sent);
    };
    expect(states()).toEqual(["approval-requested", "input-available", "input-available"]);
    await answer(true);
    // The first has run, so a new message now mustn't mark it as cancelled.
    expect(states()).toEqual(["output-available", "approval-requested", "input-available"]);
    const early = parts()[0]!.output;
    expect(JSON.stringify(early)).toContain("one");
    await answer(false);
    await answer(true);
    expect(states()).toEqual(["output-available", "output-denied", "output-available"]);
    expect(parts()[0]!.output).toEqual(early);
    expect(notebook.notes.slice(2)).toEqual(["one", "three"]);
  });

  it("records nothing without a date, and doesn't ask for approval of it", async () => {
    const h = await setup();
    const { server } = await addNotebook(h);
    const buy = (input: object) => ({
      toolCalls: [{ toolName: `${server.id}_record_buy`, input: { symbol: "KODK", ...input } }],
    });
    const script: ScriptStep[] = [
      { toolCalls: [{ toolName: "use_tools", input: { groups: ["notebook"] } }] },
      buy({}),
      buy({ date: "2026-02-03" }),
    ];
    let told = "";
    setModelOverride(
      scriptedModel((prompt) => {
        told ||= JSON.stringify(prompt).includes("NOT RECORDED") ? "yes" : "";
        return script.shift() ?? { text: "Done." };
      }),
      [FAKE_MODEL_INFO],
    );
    const user = userMessage("record my KODK buy");
    const chunks = await readChunks(await h.request("/api/chat", chatWith(server.id, [user])));
    expect(told).toBe("yes");
    expect(notebook.calls.filter((c) => c.tool === "record_buy")).toEqual([]);
    // With its date it asks as usual, and the card shows it.
    const waiting = ((await toAssistantMessage(chunks)).parts as unknown as ToolPart[]).filter(
      (part) => part.state === "approval-requested",
    );
    expect(waiting).toMatchObject([{ input: { symbol: "KODK", date: "2026-02-03" } }]);
  });

  it("does a long list with one approval, and turns down one with a hole in it", async () => {
    const h = await setup();
    const { server } = await addNotebook(h);
    const buy = (symbol: string, date?: string) => ({
      tool: "record_buy",
      symbol,
      ...(date ? { date } : {}),
    });
    const many = (...calls: object[]) => ({
      toolCalls: [{ toolName: `${server.id}_run_many`, input: { calls } }],
    });
    const note = { tool: "add_note", text: "Sheet done" };
    const script: ScriptStep[] = [
      { toolCalls: [{ toolName: "use_tools", input: { groups: ["notebook"] } }] },
      many(buy("KODK", "2026-02-03"), buy("TSLA"), { tool: "add_note" }),
      many(buy("KODK", "2026-02-03"), buy("TSLA", "2026-02-10"), note),
    ];
    let seen = "";
    setModelOverride(
      scriptedModel((prompt) => {
        seen = JSON.stringify(prompt);
        return script.shift() ?? { text: "All done." };
      }),
      [FAKE_MODEL_INFO],
    );
    const user = userMessage("record this sheet");
    const first = await toAssistantMessage(
      await readChunks(await h.request("/api/chat", chatWith(server.id, [user]))),
    );
    expect(seen).toMatch(
      /NOTHING WAS DONE.*Number 2, record_buy: it has no date.*Number 3, add_note/,
    );
    const waiting = (first.parts as unknown as ToolPart[]).filter(
      (part) => part.state === "approval-requested",
    );
    expect(waiting).toHaveLength(1);
    const acted = () => notebook.calls.filter((c) => c.tool !== "list_notes");
    expect(acted()).toEqual([]);
    const approved = first.parts.map((p) => {
      const part = p as unknown as ToolPart;
      return part.state === "approval-requested"
        ? { ...part, state: "approval-responded", approval: { ...part.approval, approved: true } }
        : p;
    }) as UIMessage["parts"];
    const sent = { ...first, parts: approved };
    await readChunks(await h.request("/api/chat", chatWith(server.id, [user, sent])));
    expect(acted().map((c) => c.args)).toEqual([
      { symbol: "KODK", date: "2026-02-03" },
      { symbol: "TSLA", date: "2026-02-10" },
      { text: "Sheet done" },
    ]);
  });

  it("stops a list at the first that fails, and says how far it got", async () => {
    const h = await setup();
    const { server } = await addNotebook(h);
    const { tools } = await mcpManager().tools(h.services.db, server);
    const runMany = runManyTool(server, tools, ["record_buy"]);
    const buy = (symbol: string) => ({
      tool: "record_buy",
      symbol,
      date: "2026-02-03",
    });
    const calls = [buy("KODK"), buy("NOPE"), buy("TSLA")];
    const result = await runMany.execute!({ calls }, {} as never);
    expect(result).toMatchObject({ ran: 1, of: 3 });
    expect((result as { error: string }).error).toMatch(
      /^The first 1 of 3 are done.*Number 2 failed: Error: no such symbol/,
    );
    expect(notebook.calls.map((c) => c.args.symbol)).toEqual(["KODK", "NOPE"]);
  });

  it("tells Alfred that an action with no answer wasn't run, and isn't blocked", async () => {
    const h = await setup();
    const { server } = await addNotebook(h);
    let seen = "";
    setModelOverride(
      scriptedModel((prompt) => {
        seen = JSON.stringify(prompt);
        return { text: "Shall I try again?" };
      }),
      [FAKE_MODEL_INFO],
    );
    const waiting = {
      id: "a1",
      role: "assistant",
      parts: [
        {
          type: `tool-${server.id}_add_note`,
          toolCallId: "c1",
          state: "output-error",
          input: { text: "one" },
          errorText: "User cancelled tool call by sending a new message.",
        },
      ],
    } as unknown as UIMessage;
    const messages = [userMessage("add a note"), waiting, userMessage("yes go ahead")];
    await readChunks(await h.request("/api/chat", chatWith(server.id, messages)));
    expect(seen).not.toContain("User cancelled");
    expect(seen).toContain("it wasn't run. Nothing is blocked");
  });

  it("tells Alfred when a server can't be reached, and still answers", async () => {
    const h = await setup();
    const { server } = await addNotebook(h);
    setMcpFetch(() =>
      Promise.reject(Object.assign(new Error("fetch failed"), { code: "ECONNREFUSED" })),
    );
    mcpManager().drop(server.id);
    let system = "";
    setModelOverride(
      scriptedModel((prompt) => {
        system = systemText(prompt);
        return { text: "The notebook isn't answering." };
      }),
      [FAKE_MODEL_INFO],
    );
    const res = await h.request("/api/chat", chatWith(server.id, [userMessage("my notes?")]));
    expect(res.status).toBe(200);
    await readChunks(res);
    expect(system).toMatch(/Notebook is unreachable right now \(Alfred couldn't reach/);
  });

  it("leaves out servers that are switched off or not asked for", async () => {
    const h = await setup();
    const { server } = await addNotebook(h);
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
