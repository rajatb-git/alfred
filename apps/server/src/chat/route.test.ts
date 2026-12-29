import { type AlfredMessageMetadata, RESEARCH_PROMPT, TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import type { UIMessage } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createAlfredAgent } from "../agent/alfred";
import { registerToolset } from "../agent/toolsets";
import { setModelOverride } from "../models/registry";
import { createHarness, json } from "../testing/harness";
import {
  FAKE_MODEL_INFO,
  lastIsToolResult,
  lastUserText,
  scriptedModel,
  systemText,
} from "../testing/mock-model";
import { readChunks, toAssistantMessage, userMessage } from "../testing/stream";
import { threadRoutes } from "../threads/routes";
import { getThread, listMessages } from "../threads/store";
import "../web/tools";
import { chatRoutes, neverSilent } from "./route";

const sendSpy = vi.fn(async ({ to }: { to: string }) => ({ sent: true, to }));

registerToolset({
  id: "files",
  tools: () => ({
    test_send: createTool({
      id: "test_send",
      description: "Send a test note",
      inputSchema: z.object({ to: z.string() }),
      requireApproval: true,
      execute: sendSpy,
    }),
  }),
});

async function setup() {
  return createHarness({
    agents: { alfred: createAlfredAgent() },
    routes: [chatRoutes, threadRoutes],
  });
}

const chat = (messages: UIMessage[], extra: Record<string, unknown> = {}) =>
  json({
    id: "thread-1",
    messages,
    modelId: FAKE_MODEL_INFO.id,
    timezone: "Europe/London",
    toolsets: ["files", "memory"],
    ...extra,
  });

afterEach(() => {
  setModelOverride(null);
  sendSpy.mockClear();
});

describe("POST /api/chat", () => {
  it("streams a scripted reply with metadata", async () => {
    setModelOverride(
      scriptedModel((prompt) => ({ text: `You said: ${lastUserText(prompt)}` })),
      [FAKE_MODEL_INFO],
    );
    const h = await setup();
    const res = await h.request("/api/chat", chat([userMessage("hello there")]));
    expect(res.status).toBe(200);
    const chunks = await readChunks(res);
    const message = await toAssistantMessage(chunks);
    const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    expect(text).toBe("You said: hello there");
    expect(message.metadata).toMatchObject({ modelId: FAKE_MODEL_INFO.id });
  });

  it("is never silent for long, and what it says instead isn't part of the reply", async () => {
    const encode = (text: string) => new TextEncoder().encode(text);
    const slow = new ReadableStream<Uint8Array>({
      async start(out) {
        out.enqueue(encode('data: {"type":"start"}\n\n'));
        await new Promise((done) => setTimeout(done, 120));
        out.enqueue(encode("data: [DONE]\n\n"));
        out.close();
      },
    });
    const response = new Response(neverSilent(slow, 25));
    const text = await response.clone().text();
    expect(text.match(/: still writing\n\n/g)!.length).toBeGreaterThan(2);
    expect(await readChunks(response)).toEqual([{ type: "start" }]);
  });

  it("keeps the whole error of a reply that failed, for the chat's export", async () => {
    setModelOverride(
      scriptedModel(() => {
        throw new Error("fetch failed", { cause: new Error("connect ECONNREFUSED") });
      }),
      [FAKE_MODEL_INFO],
    );
    const h = await setup();
    await readChunks(await h.request("/api/chat", chat([userMessage("hello")])));
    const saved = async () => (await h.services.db.execute("SELECT * FROM chat_errors")).rows;
    await vi.waitFor(async () => expect((await saved()).length).toBeGreaterThan(0));
    const [row] = await saved();
    expect(row!.thread_id).toBe("thread-1");
    expect(String(row!.error)).toMatch(/fetch failed[\s\S]*Caused by: Error: connect ECONNREFUSED/);
  });

  it("reports timing, the run's usage, and the context the last step filled", async () => {
    setModelOverride(
      scriptedModel((prompt) =>
        lastIsToolResult(prompt)
          ? { text: "Noted, I will remember that." }
          : { toolCalls: [{ toolName: TOOL.remember, input: { fact: "Likes tea" } }] },
      ),
      [FAKE_MODEL_INFO],
    );
    const h = await setup();
    const chunks = await readChunks(
      await h.request("/api/chat", chat([userMessage("remember I like tea")])),
    );
    const { metadata } = await toAssistantMessage(chunks);
    const meta = metadata as AlfredMessageMetadata;
    expect(meta.durationMs).toBeGreaterThanOrEqual(0);
    expect(meta.contextLength).toBe(FAKE_MODEL_INFO.contextLength);
    // Two steps of 42 prompt tokens each; the context is the last prompt plus its answer.
    expect(meta.usage?.inputTokens).toBe(84);
    expect(meta.contextTokens).toBe(42 + 5);
  });

  it("tells the model the time zone and what it remembers", async () => {
    let system = "";
    setModelOverride(
      scriptedModel((prompt) => {
        system = systemText(prompt);
        return { text: "ok" };
      }),
      [FAKE_MODEL_INFO],
    );
    const h = await setup();
    await h.services.db.execute({
      sql: "INSERT INTO memory_facts (id, fact, created_at) VALUES ('mem_1', 'The owner is called Alex', '2026-01-01')",
      args: [],
    });
    await readChunks(await h.request("/api/chat", chat([userMessage("hi")])));
    expect(system).toContain("Europe/London");
    expect(system).toContain("The owner is called Alex [mem_1]");
  });

  it("pauses an approval tool, runs it once when approved, and ignores a repeat", async () => {
    setModelOverride(
      scriptedModel((prompt) =>
        lastIsToolResult(prompt)
          ? { text: "Sent it." }
          : { toolCalls: [{ toolName: "test_send", input: { to: "sam@example.com" } }] },
      ),
      [FAKE_MODEL_INFO],
    );
    const h = await setup();
    const user = userMessage("send a note to sam");
    const first = await readChunks(await h.request("/api/chat", chat([user])));
    expect(first.some((chunk) => chunk.type === "tool-approval-request")).toBe(true);
    expect(sendSpy).not.toHaveBeenCalled();

    const assistant = await toAssistantMessage(first);
    const part = assistant.parts.find((p) => p.type === "tool-test_send") as {
      state: string;
      approval: Record<string, unknown>;
    };
    expect(part.state).toBe("approval-requested");
    const approved: UIMessage = {
      ...assistant,
      parts: assistant.parts.map((p) =>
        p === (part as unknown)
          ? { ...part, state: "approval-responded", approval: { ...part.approval, approved: true } }
          : p,
      ) as UIMessage["parts"],
    };

    const second = await readChunks(await h.request("/api/chat", chat([user, approved])));
    expect(sendSpy).toHaveBeenCalledTimes(1);
    const final = await toAssistantMessage(second, approved);
    const text = final.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    expect(text).toContain("Sent it.");

    const third = await h.request("/api/chat", chat([user, approved]));
    await third.text();
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  it("tells the model when the owner declines, with their reason, and doesn't run the tool", async () => {
    const seen: string[] = [];
    setModelOverride(
      scriptedModel((prompt) => {
        if (!lastIsToolResult(prompt)) {
          return { toolCalls: [{ toolName: "test_send", input: { to: "sam@example.com" } }] };
        }
        seen.push(JSON.stringify(prompt.at(-1)));
        return { text: "Understood, I won't send it." };
      }),
      [FAKE_MODEL_INFO],
    );
    const h = await setup();
    const user = userMessage("send a note to sam");
    const first = await readChunks(await h.request("/api/chat", chat([user])));
    const assistant = await toAssistantMessage(first);
    const declined: UIMessage = {
      ...assistant,
      parts: assistant.parts.map((p) =>
        p.type === "tool-test_send"
          ? {
              ...p,
              state: "approval-responded",
              approval: {
                ...(p as { approval: object }).approval,
                approved: false,
                reason: "Ask Kim instead",
              },
            }
          : p,
      ) as UIMessage["parts"],
    };
    const second = await readChunks(await h.request("/api/chat", chat([user, declined])));
    const final = await toAssistantMessage(second, declined);
    expect(sendSpy).not.toHaveBeenCalled();
    expect(final.parts.map((p) => (p.type === "text" ? p.text : "")).join("")).toContain(
      "won't send it",
    );
    expect(seen.join("\n")).toContain(
      'The owner declined this, so it wasn\'t done. Their note: \\"Ask Kim instead\\"',
    );
    // The owner's own words stay as they wrote them in the thread.
    expect(final.parts.find((p) => p.type === "tool-test_send")).toMatchObject({
      state: "output-denied",
      approval: { approved: false, reason: "Ask Kim instead" },
    });
  });

  describe("when the browser goes away", () => {
    const words = Array.from({ length: 30 }, (_, i) => `word${i}`).join(" ");
    const slowReply = (pauseMs: number) =>
      setModelOverride(
        scriptedModel(() => ({ text: words, pauseMs })),
        [FAKE_MODEL_INFO],
      );

    /** Starts a reply, reads its first chunk, and returns the reader and that chunk. */
    async function startReply(h: Awaited<ReturnType<typeof setup>>) {
      const res = await h.request("/api/chat", chat([userMessage("tell me", "u1")]));
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
      const first = (await reader.read()).value ?? "";
      const messageId = /"messageId":"([^"]+)"/.exec(first)?.[1];
      return { reader, messageId };
    }

    const savedReply = async (h: Awaited<ReturnType<typeof setup>>) => {
      const records = await listMessages(h.services.db, "thread-1");
      const reply = records.find((r) => r.id !== "u1");
      const content = reply?.content as UIMessage | undefined;
      const text = content?.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
      return { reply, text };
    };

    it("keeps writing the reply, and saves it for when the owner comes back", async () => {
      slowReply(5);
      const h = await setup();
      const { reader, messageId } = await startReply(h);
      await reader.cancel();
      await vi.waitFor(async () => expect((await savedReply(h)).text).toBe(words), {
        timeout: 5000,
      });
      const { reply } = await savedReply(h);
      expect(reply).toMatchObject({ id: messageId, parent_id: "u1", format: "ai-sdk/v6" });
      expect((reply!.content as UIMessage).metadata).not.toHaveProperty("stopped");
    });

    it("stops the reply only when asked, and keeps what it wrote", async () => {
      slowReply(40);
      const h = await setup();
      const { reader } = await startReply(h);
      await reader.read();
      const stop = await h.request("/api/chat/thread-1/stop", { method: "POST" });
      expect(stop.status).toBe(204);
      while (!(await reader.read()).done) {}
      await vi.waitFor(async () => expect((await savedReply(h)).reply).toBeDefined());
      const { reply, text } = await savedReply(h);
      expect(text?.length).toBeLessThan(words.length);
      expect((reply!.content as UIMessage).metadata).toMatchObject({ stopped: true });
    });

    it("doesn't bring a deleted chat back when the reply to it is done", async () => {
      slowReply(20);
      const h = await setup();
      const { reader } = await startReply(h);
      await reader.cancel();
      await h.request("/api/threads/thread-1", { method: "DELETE" });
      expect(await (await h.request("/api/chat/running")).json()).toEqual([]);
      expect(await getThread(h.services.db, "thread-1")).toBeUndefined();
    });

    it("lists the chats it is still writing in, until each reply is saved", async () => {
      slowReply(5);
      const h = await setup();
      const before = await h.request("/api/chat/running");
      expect(await before.json()).toEqual([]);
      const { reader } = await startReply(h);
      const during = await h.request("/api/chat/running");
      expect(await during.json()).toEqual(["thread-1"]);
      await reader.cancel();
      await vi.waitFor(
        async () => expect(await (await h.request("/api/chat/running")).json()).toEqual([]),
        { timeout: 5000 },
      );
      expect((await savedReply(h)).text).toBe(words);
    });

    it("shows a page that comes back what the reply has written so far", async () => {
      slowReply(20);
      const h = await setup();
      const { reader } = await startReply(h);
      await reader.cancel();
      await vi.waitFor(async () => {
        const body = await (await h.request("/api/chat/thread-1/writing")).json();
        expect(body.writing).toBe(true);
        expect(body.text).toMatch(/^word0 word1 word2/);
      });
      await vi.waitFor(
        async () =>
          expect(await (await h.request("/api/chat/thread-1/writing")).json()).toEqual({
            writing: false,
            text: "",
            tools: 0,
            seconds: 0,
          }),
        { timeout: 5000 },
      );
    });
  });

  it("stops after two tool calls the model filled in wrong, instead of trying all night", async () => {
    let calls = 0;
    setModelOverride(
      scriptedModel(() => {
        calls += 1;
        return { toolCalls: [{ toolName: "test_send", input: {} }] };
      }),
      [FAKE_MODEL_INFO],
    );
    const h = await setup();
    await (await h.request("/api/chat", chat([userMessage("send a note")]))).text();
    expect(calls).toBe(2);
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it("makes a /research message start with deep research, and only that", async () => {
    const offered: { tools: string[]; choice: unknown }[] = [];
    setModelOverride(
      scriptedModel((_prompt, options) => {
        offered.push({
          tools: (options.tools ?? []).map((tool) => tool.name),
          choice: options.toolChoice,
        });
        return { text: "From what I know already." };
      }),
      [FAKE_MODEL_INFO],
    );
    const h = await setup();
    const research = `${RESEARCH_PROMPT}heat pumps in cold climates`;
    await (
      await h.request("/api/chat", chat([userMessage(research)], { toolsets: ["web"] }))
    ).text();
    expect(offered[0]).toEqual({
      tools: [TOOL.deepResearch],
      choice: { type: "tool", toolName: TOOL.deepResearch },
    });

    offered.length = 0;
    await (
      await h.request("/api/chat", chat([userMessage("heat pumps?")], { toolsets: ["web"] }))
    ).text();
    expect(offered[0]?.tools).toContain(TOOL.webSearch);
    expect(offered[0]?.choice).toEqual({ type: "auto" });
  });

  it("answers 503 with advice when no model is available", async () => {
    setModelOverride(null, []);
    const h = await setup();
    const res = await h.request("/api/chat", chat([userMessage("hi")], { modelId: undefined }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("Ollama");
  });
});
