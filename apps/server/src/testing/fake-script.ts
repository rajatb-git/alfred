import type { LanguageModelV4Prompt } from "@ai-sdk/provider";
import { TOOL } from "@alfred/shared";
import { lastIsToolResult, lastUserText, type Script, systemText } from "./mock-model";

const MARKDOWN_SAMPLE = `Here is a short tour of what I can format.

## A heading

- A bullet with **bold** and *italic* text
- A [link](https://example.com)

| Day | Plan |
| --- | --- |
| Monday | Review the budget |
| Tuesday | Call the plumber |

\`\`\`ts
const greet = (name: string) => \`Good evening, \${name}.\`;
\`\`\`

> A quotation, set apart.`;

function lastToolName(prompt: LanguageModelV4Prompt): string | undefined {
  const last = prompt.at(-1);
  if (last?.role !== "tool") return undefined;
  const part = last.content.find((p) => p.type === "tool-result");
  return part?.type === "tool-result" ? part.toolName : undefined;
}

/**
 * The script the fake model follows when ALFRED_FAKE_MODEL=1, so the app can be driven end to end
 * without Ollama. Keywords in the user's message pick the behaviour.
 */
export const defaultFakeScript: Script = (prompt) => {
  if (systemText(prompt).includes("short titles")) return { text: "A quiet evening chat" };
  if (lastIsToolResult(prompt)) {
    const tool = lastToolName(prompt);
    if (tool === TOOL.remember) return { text: "Noted. I'll keep that in mind." };
    if (tool === TOOL.forget) return { text: "Done. I've let that go." };
    return { text: "That's done." };
  }
  const text = lastUserText(prompt);
  const lower = text.toLowerCase();
  if (lower.startsWith("remember ")) {
    return {
      toolCalls: [
        {
          toolName: TOOL.remember,
          input: { fact: text.slice("remember ".length), category: "preference" },
        },
      ],
    };
  }
  if (lower.includes("markdown")) return { text: MARKDOWN_SAMPLE };
  if (lower.includes("think")) {
    return {
      reasoning: "The owner wants me to reason first. I'll weigh it briefly, then answer.",
      text: "Having thought it over: yes, that plan holds up.",
    };
  }
  if (lower.includes("slow")) {
    return { text: Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ") };
  }
  return {
    text: text
      ? `You said: ${text}. I'm the fake model, so I can only echo, but the pipes all work.`
      : "I'm the fake model. Ask me anything.",
  };
};
