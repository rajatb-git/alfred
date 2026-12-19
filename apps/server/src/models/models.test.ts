import type { ModelInfo } from "@alfred/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHarness } from "../testing/harness";
import { prettyName, toModelInfo } from "./ollama";
import { clearModelCache, listModels, pickDefaultModel } from "./registry";
import { modelRoutes } from "./routes";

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
    expect(pickDefaultModel(models, "gone")).toBe("c");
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
