import type {
  LanguageModelV4CallOptions,
  LanguageModelV4Prompt,
  LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import type { ModelInfo } from "@alfred/shared";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";

export type ScriptStep = {
  reasoning?: string;
  text?: string;
  toolCalls?: { toolName: string; input: unknown }[];
  /** A pause between streamed parts, for replies that should take a while. */
  pauseMs?: number;
  /** A wait before anything streams, like a model loading into memory. */
  waitMs?: number;
  /** Leaves the reply open after its text, like a model that stalls, until it's stopped. */
  hang?: boolean;
};

export type Script = (
  prompt: LanguageModelV4Prompt,
  options: LanguageModelV4CallOptions,
) => ScriptStep;

const usage = (input: number, output: number) => ({
  inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: output, text: output, reasoning: 0 },
});

let callCounter = 0;

function chunkWords(text: string): string[] {
  return text.match(/\S+\s*/g) ?? [text];
}

/** A language model that answers from a script, so tests and e2e runs need no Ollama. */
export function scriptedModel(script: Script, modelId = "fake-model:latest"): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    provider: "fake",
    modelId,
    doStream: async (options) => {
      const step = script(options.prompt, options);
      const parts: LanguageModelV4StreamPart[] = [{ type: "stream-start", warnings: [] }];
      if (step.reasoning) {
        parts.push({ type: "reasoning-start", id: "r1" });
        for (const delta of chunkWords(step.reasoning)) {
          parts.push({ type: "reasoning-delta", id: "r1", delta });
        }
        parts.push({ type: "reasoning-end", id: "r1" });
      }
      if (step.text) {
        parts.push({ type: "text-start", id: "t1" });
        for (const delta of chunkWords(step.text))
          parts.push({ type: "text-delta", id: "t1", delta });
        parts.push({ type: "text-end", id: "t1" });
      }
      for (const call of step.toolCalls ?? []) {
        parts.push({
          type: "tool-call",
          toolCallId: `call_${++callCounter}`,
          toolName: call.toolName,
          input: JSON.stringify(call.input),
        });
      }
      if (step.hang) {
        const open = simulateReadableStream({ chunks: parts, chunkDelayInMs: step.pauseMs ?? 0 });
        return {
          stream: open.pipeThrough(new TransformStream({ flush: () => new Promise(() => {}) })),
        };
      }
      parts.push({
        type: "finish",
        finishReason: {
          unified: step.toolCalls?.length ? "tool-calls" : "stop",
          raw: undefined,
        },
        usage: usage(42, step.text ? chunkWords(step.text).length : 4),
      });
      return {
        stream: simulateReadableStream({
          chunks: parts,
          initialDelayInMs: step.waitMs ?? 0,
          chunkDelayInMs: step.pauseMs ?? 0,
        }),
      };
    },
    doGenerate: async (options) => {
      const step = script(options.prompt, options);
      return {
        content: [{ type: "text", text: step.text ?? "" }],
        finishReason: { unified: "stop", raw: undefined },
        usage: usage(20, 5),
        warnings: [],
      };
    },
  });
}

export const FAKE_MODEL_INFO: ModelInfo = {
  id: "fake-model:latest",
  name: "Fake Model",
  family: "fake",
  parameterSize: "0B",
  contextLength: 32768,
  capabilities: { vision: true, tools: true, thinking: true },
};

/** A second model for fake mode, so switching models can be tried. It answers the same way. */
export const SPARE_MODEL_INFO: ModelInfo = {
  id: "spare-model:latest",
  name: "Spare Model",
  family: "fake",
  parameterSize: "0B",
  contextLength: 8192,
  capabilities: { vision: false, tools: true, thinking: false },
};

/** Text of the last user message in a prompt, without the time and the notes it starts with. */
export function lastUserText(prompt: LanguageModelV4Prompt): string {
  for (let i = prompt.length - 1; i >= 0; i--) {
    const message = prompt[i]!;
    if (message.role !== "user") continue;
    return message.content
      .map((part) => (part.type === "text" ? part.text : ""))
      .join(" ")
      .replace(/^(\[[^\]]*\]\s*)+/, "")
      .trim();
  }
  return "";
}

/** Whether the conversation's latest turn is a tool result. */
export function lastIsToolResult(prompt: LanguageModelV4Prompt): boolean {
  return prompt.at(-1)?.role === "tool";
}

export function systemText(prompt: LanguageModelV4Prompt): string {
  return prompt
    .filter((message) => message.role === "system")
    .map((message) => message.content)
    .join("\n");
}
