import type { ModelInfo } from "@alfred/shared";

type FetchLike = typeof fetch;

export type OllamaTag = {
  name: string;
  model?: string;
  size?: number;
  modified_at?: string;
  details?: {
    family?: string;
    families?: string[];
    parameter_size?: string;
    quantization_level?: string;
  };
};

export type OllamaShow = {
  capabilities?: string[];
  model_info?: Record<string, unknown>;
  details?: OllamaTag["details"];
};

export class OllamaError extends Error {
  override name = "OllamaError";
}

async function getJson<T>(fetchImpl: FetchLike, url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(8000) });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new OllamaError(`Can't reach Ollama at ${new URL(url).origin} (${reason})`);
  }
  if (!response.ok) {
    throw new OllamaError(`Ollama answered ${response.status} for ${new URL(url).pathname}`);
  }
  return (await response.json()) as T;
}

export async function fetchTags(
  baseUrl: string,
  fetchImpl: FetchLike = fetch,
): Promise<OllamaTag[]> {
  const body = await getJson<{ models?: OllamaTag[] }>(fetchImpl, `${baseUrl}/api/tags`);
  return body.models ?? [];
}

/** The models Ollama holds in memory now, from /api/ps. */
export async function fetchLoaded(
  baseUrl: string,
  fetchImpl: FetchLike = fetch,
): Promise<string[]> {
  const body = await getJson<{ models?: { name: string }[] }>(fetchImpl, `${baseUrl}/api/ps`);
  return (body.models ?? []).map((model) => model.name);
}

export async function fetchShow(
  baseUrl: string,
  model: string,
  fetchImpl: FetchLike = fetch,
): Promise<OllamaShow> {
  return getJson<OllamaShow>(fetchImpl, `${baseUrl}/api/show`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model }),
  });
}

/** Ollama reports the context window as `<architecture>.context_length`. */
export function contextLengthOf(show: OllamaShow): number | undefined {
  for (const [key, value] of Object.entries(show.model_info ?? {})) {
    if (key.endsWith(".context_length") && typeof value === "number") return value;
  }
  return undefined;
}

const EMBEDDING_FAMILIES = ["bert", "nomic-bert", "embed"];

export function isEmbeddingOnly(tag: OllamaTag, show: OllamaShow): boolean {
  const capabilities = show.capabilities ?? [];
  if (capabilities.includes("embedding") && !capabilities.includes("completion")) return true;
  const family = (tag.details?.family ?? "").toLowerCase();
  return !capabilities.length && EMBEDDING_FAMILIES.some((f) => family.includes(f));
}

export function toModelInfo(tag: OllamaTag, show: OllamaShow): ModelInfo {
  const capabilities = new Set(show.capabilities ?? []);
  const details = show.details ?? tag.details ?? {};
  return {
    id: tag.name,
    name: prettyName(tag.name),
    family: details.family,
    parameterSize: details.parameter_size,
    quantization: details.quantization_level,
    sizeBytes: tag.size,
    contextLength: contextLengthOf(show),
    capabilities: {
      vision: capabilities.has("vision"),
      tools: capabilities.has("tools"),
      thinking: capabilities.has("thinking"),
    },
  };
}

/** `qwen3-vl:8b` becomes `Qwen3 VL 8B`; `latest` tags are dropped. */
export function prettyName(id: string): string {
  const [base = id, tag] = id.split(":");
  const words = base
    .split("/")
    .pop()!
    .split(/[-_]/)
    .map((word) => (/^(vl|llm|r1|moe|it|qat)$/i.test(word) ? word.toUpperCase() : word))
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1));
  const suffix = tag && tag !== "latest" ? ` ${tag.replace(/b$/i, "B")}` : "";
  return `${words.join(" ")}${suffix}`;
}
