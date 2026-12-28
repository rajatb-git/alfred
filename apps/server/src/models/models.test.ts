import fs from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { ModelInfo } from "@alfred/shared";
import { generateText } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bootstrap } from "../bootstrap";
import { loadConfig } from "../config";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { createHarness } from "../testing/harness";
import { FAKE_MODEL_INFO } from "../testing/mock-model";
import { createThread, upsertMessage } from "../threads/store";
import { prettyName, toModelInfo } from "./ollama";
import {
  clearModelCache,
  contextWindow,
  createChatModel,
  findModel,
  listModels,
  ollamaProviderOptions,
  pickDefaultModel,
} from "./registry";
import { modelRoutes, modelSpeeds } from "./routes";

const model = (id: string, caps: Partial<ModelInfo["capabilities"]> = {}): ModelInfo => ({
  id,
  name: id,
  capabilities: { vision: false, tools: false, thinking: false, ...caps },
});

function fakeOllama(handlers: Record<string, unknown>) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/tags") return Response.json(handlers.tags);
    if (url.pathname === "/api/show") {
      const { model: name } = JSON.parse(String(init?.body));
      return Response.json((handlers.show as Record<string, unknown>)[name]);
    }
    return new Response("no", { status: 404 });
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearModelCache();
});

describe("toModelInfo", () => {
  it("parses capabilities and context length", () => {
    const info = toModelInfo(
      { name: "qwen3-vl:8b", details: { family: "qwen3vl", parameter_size: "8.8B" } },
      {
        capabilities: ["completion", "vision", "tools", "thinking"],
        model_info: { "qwen3vl.context_length": 262144 },
      },
    );
    expect(info).toMatchObject({
      id: "qwen3-vl:8b",
      name: "Qwen3 VL 8B",
      contextLength: 262144,
      capabilities: { vision: true, tools: true, thinking: true },
    });
  });

  it("names models nicely", () => {
    expect(prettyName("llama3.2:latest")).toBe("Llama3.2");
    expect(prettyName("hf.co/user/mistral-small:24b")).toBe("Mistral Small 24B");
  });
});

describe("pickDefaultModel", () => {
  const models = [
    model("a"),
    model("b", { tools: true }),
    model("c", { tools: true, vision: true }),
  ];
  it("prefers a saved model that still exists", () => {
    expect(pickDefaultModel(models, "a")).toBe("a");
  });
  it("ignores a saved model that was removed", () => {
    expect(pickDefaultModel(models, "gone")).toBe("b");
  });
  it("prefers a text model with tools over a slower vision one", () => {
    expect(
      pickDefaultModel([model("c", { tools: true, vision: true }), model("b", { tools: true })]),
    ).toBe("b");
    expect(pickDefaultModel([model("a"), model("c", { tools: true, vision: true })])).toBe("c");
  });
  it("falls back to tools, then anything", () => {
    expect(pickDefaultModel([model("a"), model("b", { tools: true })])).toBe("b");
    expect(pickDefaultModel([model("a")])).toBe("a");
    expect(pickDefaultModel([])).toBeNull();
  });
});

describe("listModels", () => {
  it("reports Ollama as unreachable instead of throwing", async () => {
    await createHarness({ env: { OLLAMA_URL: "http://127.0.0.1:9" } });
    const result = await listModels({ fresh: true });
    expect(result.reachable).toBe(false);
    expect(result.models).toEqual([]);
    expect(result.error).toContain("Can't reach Ollama");
  });

  it("drops embedding-only models", async () => {
    await createHarness();
    const fetchImpl = fakeOllama({
      tags: { models: [{ name: "nomic-embed-text:latest" }, { name: "qwen3:0.6b" }] },
      show: {
        "nomic-embed-text:latest": { capabilities: ["embedding"] },
        "qwen3:0.6b": { capabilities: ["completion", "tools", "thinking"] },
      },
    });
    const result = await listModels({ fresh: true, fetchImpl: fetchImpl as typeof fetch });
    expect(result.models.map((m) => m.id)).toEqual(["qwen3:0.6b"]);
  });

  it("serves the list and saved default over HTTP", async () => {
    const h = await createHarness({ routes: [modelRoutes] });
    vi.stubGlobal(
      "fetch",
      fakeOllama({
        tags: { models: [{ name: "a:1b" }, { name: "b:2b" }] },
        show: {
          "a:1b": { capabilities: ["completion"] },
          "b:2b": { capabilities: ["completion", "tools"] },
        },
      }),
    );
    const first = await (await h.request("/api/models?fresh=1")).json();
    expect(first.reachable).toBe(true);
    expect(first.defaultModelId).toBe("b:2b");
    const put = await h.request("/api/settings/default-model", {
      method: "PUT",
      body: JSON.stringify({ modelId: "a:1b" }),
    });
    expect(put.status).toBe(200);
    const second = await (await h.request("/api/models")).json();
    expect(second.defaultModelId).toBe("a:1b");
  });
});

describe("GET /api/models/loaded", () => {
  it("lists the models Ollama has in memory, or null when it can't say", async () => {
    const h = await createHarness({ routes: [modelRoutes] });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ models: [{ name: "qwen3:0.6b" }] })),
    );
    expect(await (await h.request("/api/models/loaded")).json()).toEqual({
      loaded: ["qwen3:0.6b"],
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("refused");
      }),
    );
    expect(await (await h.request("/api/models/loaded")).json()).toEqual({ loaded: null });
    vi.unstubAllGlobals();
  });
});

describe("modelSpeeds", () => {
  it("gives each model's typical writing speed and wait, from its replies", async () => {
    const { services } = await createHarness();
    const { db } = services;
    await createThread(db, { id: "t" });
    const reply = (
      id: string,
      modelId: string,
      durationMs: number,
      firstTokenMs: number,
      outputTokens: number,
    ) =>
      upsertMessage(db, "t", {
        id,
        parent_id: null,
        format: "ai-sdk/v6",
        content: {
          role: "assistant",
          parts: [],
          metadata: { modelId, durationMs, firstTokenMs, usage: { outputTokens } },
        },
      });
    await reply("1", "quick", 3000, 1000, 80);
    await reply("2", "quick", 2000, 1000, 40);
    await reply("3", "quick", 5000, 1000, 160);
    await reply("4", "slow", 12_000, 10_000, 20);
    await upsertMessage(db, "t", {
      id: "5",
      parent_id: null,
      format: "ai-sdk/v6",
      content: { role: "user", parts: [] },
    });
    expect(await modelSpeeds(db)).toEqual({
      quick: { tokensPerSecond: 40, firstWordMs: 1000, replies: 3 },
      slow: { tokensPerSecond: 10, firstWordMs: 10_000, replies: 1 },
    });
  });
});

describe("the Ollama address", () => {
  const put = (h: Awaited<ReturnType<typeof createHarness>>, url: string) =>
    h.request("/api/settings/ollama-url", { method: "PUT", body: JSON.stringify({ url }) });

  it("can be changed in the app, and Alfred asks Ollama there at once", async () => {
    const h = await createHarness({ routes: [modelRoutes] });
    const ollama = fakeOllama({
      tags: { models: [{ name: "a:1b" }] },
      show: { "a:1b": { capabilities: ["completion"] } },
    });
    vi.stubGlobal("fetch", ollama);
    const res = await put(h, "192.168.1.20");
    expect(await res.json()).toEqual({ ollamaUrl: "http://192.168.1.20:11434" });
    const models = await (await h.request("/api/models?fresh=1")).json();
    expect(models).toMatchObject({ reachable: true, ollamaUrl: "http://192.168.1.20:11434" });
    expect(String(ollama.mock.calls[0]?.[0])).toBe("http://192.168.1.20:11434/api/tags");
  });

  it("tidies what was typed, and turns away what isn't an address", async () => {
    const h = await createHarness({ routes: [modelRoutes] });
    const saved = async (url: string) => (await (await put(h, url)).json()).ollamaUrl;
    expect(await saved("ollama.lan:8080")).toBe("http://ollama.lan:8080");
    expect(await saved("https://ollama.example.com/")).toBe("https://ollama.example.com");
    expect(await saved(" http://10.0.0.5:11434/ ")).toBe("http://10.0.0.5:11434");
    expect((await put(h, "ftp://ollama.lan")).status).toBe(400);
    expect((await put(h, "")).status).toBe(400);
  });

  it("is kept across restarts, ahead of OLLAMA_URL", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "alfred-ollama-"));
    const env = { NODE_ENV: "test", DATA_DIR: dataDir, OLLAMA_URL: "http://127.0.0.1:11434" };
    const first = await bootstrap(undefined, loadConfig(env));
    expect(first.config.ollamaUrl).toBe("http://127.0.0.1:11434");
    await setSetting(first.db, SETTING.ollamaUrl, "http://192.168.1.20:11434");
    const second = await bootstrap(undefined, loadConfig(env));
    expect(second.config.ollamaUrl).toBe("http://192.168.1.20:11434");
  });
});

describe("the context size", () => {
  it("can be set in the app, wins over the settings file, and is what replies measure against", async () => {
    const h = await createHarness({ routes: [modelRoutes] });
    const put = (numCtx: unknown) =>
      h.request("/api/settings/context-size", { method: "PUT", body: JSON.stringify({ numCtx }) });
    expect((await put(1000)).status).toBe(400);
    expect(await (await put(65_536)).json()).toEqual({ numCtx: 65_536 });
    expect(h.services.config.ollamaNumCtx).toBe(65_536);
    expect(contextWindow(undefined)).toBe(65_536);
    expect(contextWindow({ ...FAKE_MODEL_INFO, contextLength: 8192 })).toBe(8192);
    expect(await getSetting(h.services.db, SETTING.ollamaNumCtx)).toBe(65_536);
  });
});

it("asks everything with the same context size, so Ollama needn't load the model again", async () => {
  const sizes: (number | undefined)[] = [];
  const ollama = createServer((request, response) => {
    let said = "";
    request.on("data", (chunk) => {
      said += chunk;
    });
    request.on("end", () => {
      const answers: Record<string, unknown> = {
        "/api/tags": { models: [{ name: "small:1b" }] },
        "/api/show": { capabilities: ["completion"], model_info: { "x.context_length": 4096 } },
        "/api/chat": {
          model: "small:1b",
          created_at: "2026-12-28T00:00:00Z",
          message: { role: "assistant", content: "Hi" },
          done: true,
        },
      };
      if (request.url === "/api/chat") sizes.push(JSON.parse(said).options?.num_ctx);
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(answers[request.url!]));
    });
  });
  await new Promise<void>((resolve) => ollama.listen(0, "127.0.0.1", resolve));
  const { services } = await createHarness({});
  services.config.ollamaUrl = `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`;
  const model = createChatModel("small:1b");
  try {
    // A short question between chats doesn't say, and a chat does.
    await generateText({ model, prompt: "Hello", maxOutputTokens: 5 });
    const options = ollamaProviderOptions(await findModel("small:1b"), false);
    await generateText({ model, prompt: "Hello", providerOptions: options });
    expect(sizes).toEqual([4096, 4096]);
  } finally {
    ollama.close();
  }
});
