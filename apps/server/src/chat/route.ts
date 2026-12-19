import { type AlfredMessageMetadata, chatRequestBodySchema } from "@alfred/shared";
import { handleChatStream } from "@mastra/ai-sdk";
import { createUIMessageStreamResponse, type UIMessage } from "ai";
import { ALFRED_AGENT_ID } from "../agent/alfred";
import { makeRequestContext, safeTimezone } from "../agent/context";
import type { ProtectedRoutes } from "../app";
import { findModel, ollamaProviderOptions, resolveDefaultModelId } from "../models/registry";
import "./declines";
import { prepareMessages } from "./prepare";

export const MAX_STEPS = 12;

export const chatRoutes: ProtectedRoutes = (app, s) => {
  app.post("/api/chat", async (c) => {
    const parsed = chatRequestBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid chat request" }, 400);
    const body = parsed.data;

    const modelId = body.modelId || (await resolveDefaultModelId());
    if (!modelId) {
      return c.json(
        {
          error:
            "No chat model is available. Check that Ollama is running and has a model installed (for example `ollama pull qwen3-vl:8b`).",
        },
        503,
      );
    }
    const model = await findModel(modelId);
    const messages = await prepareMessages(body.messages as UIMessage[], model);
    const timezone = safeTimezone(body.timezone);
    const requestContext = makeRequestContext({
      threadId: body.id,
      modelId,
      model,
      think: Boolean(body.think),
      toolsets: body.toolsets,
      timezone,
      now: new Date(),
    });

    const started = Date.now();
    let firstTokenAt: number | undefined;
    let contextTokens: number | undefined;
    const stream = await handleChatStream({
      mastra: s.mastra,
      agentId: ALFRED_AGENT_ID,
      version: "v7",
      sendReasoning: true,
      sendSources: true,
      params: {
        messages,
        trigger: body.trigger,
        requestContext,
        maxSteps: MAX_STEPS,
        providerOptions: ollamaProviderOptions(model, body.think),
        abortSignal: c.req.raw.signal,
      },
      messageMetadata: ({ part }): AlfredMessageMetadata | undefined => {
        if (!firstTokenAt && (part.type === "text-delta" || part.type === "reasoning-delta")) {
          firstTokenAt = Date.now();
        }
        // Each step resends the whole conversation, so the last step's prompt and answer are what
        // the context holds; the run's totals count earlier prompts again.
        if (part.type === "finish-step") {
          const { inputTokens = 0, outputTokens = 0 } = part.usage ?? {};
          if (inputTokens + outputTokens > 0) contextTokens = inputTokens + outputTokens;
        }
        if (part.type === "start") {
          return { modelId, createdAt: started, contextLength: model?.contextLength };
        }
        if (part.type === "finish") {
          const usage = part.totalUsage;
          return {
            modelId,
            durationMs: Date.now() - started,
            firstTokenMs: firstTokenAt ? firstTokenAt - started : undefined,
            contextLength: model?.contextLength,
            contextTokens,
            usage: {
              inputTokens: usage?.inputTokens,
              outputTokens: usage?.outputTokens,
              totalTokens: usage?.totalTokens,
              reasoningTokens: usage?.outputTokenDetails?.reasoningTokens,
            },
          };
        }
        return undefined;
      },
      onError: (error) => {
        console.error("[alfred] chat stream error:", error);
        return friendlyError(error, s.config.ollamaUrl);
      },
    });
    return createUIMessageStreamResponse({ stream });
  });
};

export function friendlyError(error: unknown, ollamaUrl: string): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/ECONNREFUSED|fetch failed|ENOTFOUND|EHOSTUNREACH/i.test(message)) {
    return `Can't reach Ollama at ${ollamaUrl}. Is it running?`;
  }
  if (/does not support tools/i.test(message)) {
    return "This model can't use tools. Pick a model with the Tools badge, or turn the toolsets off.";
  }
  if (/does not support (images|vision)|image input/i.test(message)) {
    return "This model can't see images. Pick a model with the Vision badge.";
  }
  if (/model .* not found|pull/i.test(message)) {
    return "That model isn't installed in Ollama any more. Pick another one.";
  }
  return message;
}
