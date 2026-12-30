import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { ModelInfo } from "@alfred/shared";
import { createOllama } from "ollama-ai-provider-v2";
import { Agent, fetch as undiciFetch } from "undici";
import { services } from "../services";
import { getSetting, SETTING } from "../settings/store";
import { fetchShow, fetchTags, isEmbeddingOnly, toModelInfo } from "./ollama";

type ModelList = { reachable: boolean; models: ModelInfo[]; error?: string };

const CACHE_MS = 30_000;
/** Ollama may be back any moment. */
const UNREACHABLE_CACHE_MS = 3_000;
let cache: { at: number; url: string; value: ModelList } | undefined;
let override: LanguageModelV4 | ((modelId: string) => LanguageModelV4) | null = null;
let overrideModels: ModelInfo[] | null = null;

// Node gives up on a response after five minutes without a byte, and the reply then quietly
// starts over. A model loading into memory, or thinking hard on a slow machine, can take longer.
const WAIT_FOR_MODEL_MS = 30 * 60_000;
const slowModelDispatcher = new Agent({
  headersTimeout: WAIT_FOR_MODEL_MS,
  bodyTimeout: WAIT_FOR_MODEL_MS,
});
const ollamaFetch = (async (input: string, init?: RequestInit) => {
  let body = init?.body as string | undefined;
  if (typeof body === "string") {
    // Asked with another context size, Ollama loads the whole model again, and once more for the
    // next chat. So every question has the same one, the short ones between chats too.
    const asked = JSON.parse(body);
    const num_ctx = asked.options?.num_ctx ?? contextWindow(await findModel(asked.model));
    body = JSON.stringify({ ...asked, options: { ...asked.options, num_ctx } });
  }
  return undiciFetch(input, {
    ...(init as object),
    body,
    dispatcher: slowModelDispatcher,
  });
}) as unknown as typeof fetch;

/** Lets tests and the end-to-end suite replace Ollama with a scripted model. */
export function setModelOverride(
  model: LanguageModelV4 | ((modelId: string) => LanguageModelV4) | null,
  models: ModelInfo[] | null = null,
): void {
  override = model;
  overrideModels = models;
  cache = undefined;
}

export function hasModelOverride(): boolean {
  return override !== null;
}

export function clearModelCache(): void {
  cache = undefined;
}

export async function listModels(
  options: { fresh?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<ModelList> {
  if (overrideModels) return { reachable: true, models: overrideModels };
  const { config } = services();
  const now = Date.now();
  const keeps = cache?.value.reachable === false ? UNREACHABLE_CACHE_MS : CACHE_MS;
  if (!options.fresh && cache && cache.url === config.ollamaUrl && now - cache.at < keeps) {
    return cache.value;
  }
  let value: ModelList;
  try {
    const tags = await fetchTags(config.ollamaUrl, options.fetchImpl);
    const shows = await Promise.all(
      tags.map((tag) => fetchShow(config.ollamaUrl, tag.name, options.fetchImpl).catch(() => ({}))),
    );
    const models = tags
      .map((tag, index) => ({ tag, show: shows[index]! }))
      .filter(({ tag, show }) => !isEmbeddingOnly(tag, show))
      .map(({ tag, show }) => toModelInfo(tag, show))
      .sort((a, b) => a.name.localeCompare(b.name));
    value = { reachable: true, models };
  } catch (error) {
    value = {
      reachable: false,
      models: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
  cache = { at: now, url: config.ollamaUrl, value };
  return value;
}

/** The saved choice if still installed, else the configured default, else the most capable. */
export function pickDefaultModel(
  models: ModelInfo[],
  saved?: string | null,
  configured?: string | null,
): string | null {
  const installed = new Set(models.map((model) => model.id));
  if (saved && installed.has(saved)) return saved;
  if (configured && installed.has(configured)) return configured;
  // A text model with tools first: vision models are slower, and some think whether asked or not.
  // A picture sent to a text model gets a warning that suggests switching.
  const textWithTools = models.find(
    (model) => model.capabilities.tools && !model.capabilities.vision,
  );
  if (textWithTools) return textWithTools.id;
  const tools = models.find((model) => model.capabilities.tools);
  return tools?.id ?? models[0]?.id ?? null;
}

export async function resolveDefaultModelId(): Promise<string | null> {
  const { db, config } = services();
  const { models } = await listModels();
  const saved = await getSetting<string>(db, SETTING.defaultModel);
  return pickDefaultModel(models, saved, config.defaultModel);
}

export async function findModel(modelId: string): Promise<ModelInfo | undefined> {
  const { models } = await listModels();
  return models.find((model) => model.id === modelId);
}

export function createChatModel(modelId: string): LanguageModelV4 {
  if (override) return typeof override === "function" ? override(modelId) : override;
  const { config } = services();
  const ollama = createOllama({ baseURL: `${config.ollamaUrl}/api`, fetch: ollamaFetch });
  return ollama(modelId);
}

/** How many tokens Ollama holds for a chat: the size set for Alfred, or less if the model can't. */
export function contextWindow(model: ModelInfo | undefined): number {
  const { config } = services();
  return Math.min(config.ollamaNumCtx, model?.contextLength ?? config.ollamaNumCtx);
}

/** Provider options for one request: context window and the Think switch. */
export function ollamaProviderOptions(model: ModelInfo | undefined, think: boolean | undefined) {
  const numCtx = contextWindow(model);
  const options: { think?: boolean; options: { num_ctx: number } } = {
    options: { num_ctx: numCtx },
  };
  if (model?.capabilities.thinking) options.think = Boolean(think);
  return { ollama: options };
}
