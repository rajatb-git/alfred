import type { LanguageModelV4Prompt } from "@ai-sdk/provider";
import { TOOL } from "@alfred/shared";
import { googleAnswer, googleStep } from "./fake-script-google";
import { homeAnswer, homeStep } from "./fake-script-home";
import {
  answerNeeded,
  billsIn,
  bookingsIn,
  eventIn,
  parcelsIn,
  returnIn,
  taxFormIn,
  thingsAnswer,
  thingsStep,
  tripPart,
} from "./fake-script-packages-manuals";
import { proxmoxAnswer, proxmoxStep } from "./fake-script-proxmox";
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

A formula: \\( a^2 + b^2 = c^2 \\)

Another, in dollars: $ x^2 + 1 $, and a price: $5.

> A quotation, set apart.`;

function lastUserHasImage(prompt: LanguageModelV4Prompt): boolean {
  const last = [...prompt].reverse().find((message) => message.role === "user");
  return (
    last?.role === "user" &&
    last.content.some((part) => part.type === "file" && part.mediaType.startsWith("image/"))
  );
}

function lastToolResult(
  prompt: LanguageModelV4Prompt,
): { toolName: string; value: Record<string, unknown>; text?: string } | undefined {
  const last = prompt.at(-1);
  if (last?.role !== "tool") return undefined;
  const part = last.content.find((p) => p.type === "tool-result");
  if (part?.type !== "tool-result") return undefined;
  const value =
    part.output.type === "json" && part.output.value && typeof part.output.value === "object"
      ? (part.output.value as Record<string, unknown>)
      : {};
  const text = part.output.type === "text" ? part.output.value : undefined;
  return { toolName: part.toolName, value, ...(text !== undefined ? { text } : {}) };
}

type Cited = { n?: number; url: string; title: string };

/** An answer that cites the first sources of a web tool result as [n](url). */
function citedAnswer(value: Record<string, unknown>): string {
  if (typeof value.error === "string") return `The search didn't work: ${value.error}`;
  const list = (Array.isArray(value.results) ? value.results : value.sources) as
    | Cited[]
    | undefined;
  const sources = (list ?? []).slice(0, 2);
  if (!sources.length) return "I couldn't find anything useful.";
  const [first, second] = sources;
  const cite = (s: Cited, i: number) => `[${s.n ?? i + 1}](${s.url})`;
  // The slips small models make with citations, for the tidy-up to fix.
  if (second && String(value.query).includes("sloppy")) {
    return `A starter wants a daily feed [n](${first!.url}) [n](${first!.url}), and it slows down below 20 °C [n](2) [1](${first!.url}) [1](${first!.url}), or so says [n](9). A made-up page [3](https://made-up.example/story) is no source.`;
  }
  return second
    ? `A starter wants a daily feed at room temperature ${cite(first!, 0)}, and it slows right down below 20 °C ${cite(second, 1)}.`
    : `Here's what I found: ${first!.title} ${cite(first!, 0)}.`;
}

/**
 * The script the fake model follows when ALFRED_FAKE_MODEL=1, so the app can be driven end to end
 * without Ollama. Keywords in the user's message pick the behaviour.
 */
export const defaultFakeScript: Script = (prompt, options) => {
  if (systemText(prompt).includes("short titles")) {
    // "About" and the first three words the owner wrote, so each chat gets its own title.
    const first = /user: ([^\n]*)/.exec(lastUserText(prompt))?.[1] ?? "";
    const words = first
      .replace(/[^\p{L}\p{N}\s]/gu, "")
      .split(/\s+/)
      .filter(Boolean);
    return { text: words.length ? `About ${words.slice(0, 3).join(" ")}` : "A quiet evening chat" };
  }
  if (systemText(prompt).includes("what a message they got is about")) {
    const [, from = "", message = ""] =
      /From: (.*)\nMessage: (.*)/.exec(lastUserText(prompt)) ?? [];
    return { text: `${from} writes about ${message.split(" ").slice(-1)}` };
  }
  if (systemText(prompt).includes("what's going on in their life today")) return { text: "1: 3" };
  if (systemText(prompt).includes("You sort notifications")) {
    const note = lastUserText(prompt).split("Notification:")[1] ?? "";
    if (/\bcar\b/i.test(note)) {
      return { text: '{"action":"drop","reason":"Cars are ignored."}' };
    }
    if (/\bperson\b/i.test(note)) {
      return {
        text: '{"action":"rewrite","title":"Someone at the door","message":"A person is on the porch.","reason":"People at the door matter."}',
      };
    }
    return { text: '{"action":"send","reason":"It looks worth knowing."}' };
  }
  if (systemText(prompt).includes("list the bills and subscriptions")) {
    return { text: billsIn(lastUserText(prompt)) };
  }
  if (systemText(prompt).includes("what was bought can be returned")) {
    return { text: returnIn(lastUserText(prompt)) };
  }
  if (systemText(prompt).includes("about a tax form")) {
    return { text: taxFormIn(lastUserText(prompt)) };
  }
  if (systemText(prompt).includes("whether it needs an answer")) {
    return { text: answerNeeded(lastUserText(prompt)) };
  }
  if (systemText(prompt).includes("owner's morning brief")) {
    return { text: "Your power bill is due soon, and a parcel comes today." };
  }
  if (systemText(prompt).includes("list the parcels"))
    return { text: parcelsIn(lastUserText(prompt)) };
  if (systemText(prompt).includes("You read one calendar event")) {
    return { text: eventIn(lastUserText(prompt)) };
  }
  if (systemText(prompt).includes("list the travel bookings")) {
    return { text: bookingsIn(lastUserText(prompt)) };
  }
  if (systemText(prompt).includes("You write one part of a page about someone's trip")) {
    return { text: tripPart(lastUserText(prompt)) };
  }
  if (systemText(prompt).includes("You open a page about someone's trip")) {
    return { text: "Five easy days of hills, tiles and coffee. You land in time for lunch." };
  }
  if (systemText(prompt).includes("list the upkeep")) {
    return { text: '{"upkeep": [{"task": "Descale", "every": 3, "unit": "month", "page": 4}]}' };
  }
  if (systemText(prompt).includes("You plan web searches")) {
    return { text: '["sourdough starter feeding schedule", "starter fermentation temperature"]' };
  }
  // A group that has just been loaded: carry on with what the owner asked.
  if (lastIsToolResult(prompt) && lastToolResult(prompt)?.toolName !== TOOL.useTools) {
    const result = lastToolResult(prompt);
    if (result?.toolName === TOOL.remember) return { text: "Noted. I'll keep that in mind." };
    const declined = result?.text?.startsWith("The owner declined") ? result.text : undefined;
    const google = result && googleAnswer(result.toolName, result.value, declined);
    if (google) return { text: google };
    const home = result && homeAnswer(result.toolName, result.value, declined);
    if (home) return { text: home };
    const proxmox = result && proxmoxAnswer(result.toolName, result.value, declined);
    if (proxmox) return { text: proxmox };
    const things = result && thingsAnswer(result.toolName, result.value);
    if (things) return { text: things };
    if (result?.toolName === TOOL.forget) return { text: "Done. I've let that go." };
    if (
      result?.toolName === TOOL.webSearch ||
      result?.toolName === TOOL.deepResearch ||
      result?.toolName === TOOL.readPage
    ) {
      return { text: citedAnswer(result.value) };
    }
    return { text: "That's done." };
  }
  const text = lastUserText(prompt);
  const lower = text.toLowerCase();
  // Asked to load a brokerage's file, the import is the only tool on offer.
  const [importer] = options.tools ?? [];
  if (options.tools?.length === 1 && importer?.name.endsWith("_import_file")) {
    const file = /<document id="([^"]+)"/.exec(text)?.[1];
    return { toolCalls: [{ toolName: importer.name, input: { file, account: "RB Main" } }] };
  }
  const document = /<document id="[^"]+" name="([^"]+)"[^>]*>\n([^\n]*)/.exec(text);
  if (document) {
    return { text: `I read "${document[1]}". It starts: ${document[2]!.slice(0, 80)}` };
  }
  if (text.startsWith("This is a snapshot from the camera")) {
    return { text: "A parcel is on the doorstep, and nobody is at the door." };
  }
  if (lastUserHasImage(prompt)) return { text: "I can see the image you sent." };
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
  const toolNames = (options.tools ?? []).map((tool) => tool.name);
  if (lower === "record my sheet") {
    // Forty rows for the browser test's own MCP server, "Notebook".
    const toolName = toolNames.find((name) => name.endsWith("_run_many"));
    if (!toolName) {
      return { toolCalls: [{ toolName: TOOL.useTools, input: { groups: ["notebook"] } }] };
    }
    const calls = Array.from({ length: 40 }, (_, i) => ({
      tool: "record_buy",
      symbol: `SYM${i + 1}`,
      date: `2026-02-${String((i % 28) + 1).padStart(2, "0")}`,
    }));
    return { toolCalls: [{ toolName, input: { calls } }] };
  }
  const homeOn =
    toolNames.includes(TOOL.homeStates) || JSON.stringify(options.tools).includes("- home: ");
  const step =
    thingsStep(text) || proxmoxStep(text) || (homeOn && homeStep(text)) || googleStep(text);
  if (step) {
    // Tools are named for their group, such as gmail_search.
    const tool = step.toolCalls![0]!.toolName;
    const load =
      toolNames.includes(TOOL.useTools) && !toolNames.includes(tool) && !lastIsToolResult(prompt);
    return load
      ? { toolCalls: [{ toolName: TOOL.useTools, input: { groups: [tool.split("_")[0]] } }] }
      : step;
  }
  const search = /^(?:search|look up) (?:for )?(.+)/i.exec(text);
  if (search) return { toolCalls: [{ toolName: TOOL.webSearch, input: { query: search[1] } }] };
  const research = /^research (.+)/i.exec(text);
  if (research) {
    return {
      toolCalls: [{ toolName: TOOL.deepResearch, input: { question: research[1], depth: 1 } }],
    };
  }
  const link = /^read (https?:\/\/\S+)/i.exec(text);
  if (link) return { toolCalls: [{ toolName: TOOL.readPage, input: { url: link[1] } }] };
  if (lower.includes("markdown")) return { text: MARKDOWN_SAMPLE };
  if (lower.includes("write it out")) {
    // Small models sometimes write a tool call into the reply instead of making it.
    return {
      text: 'Sending it now.\n<tool_call>\n{"name": "gmail_send", "arguments": {"to": "sam@example.com"}}\n</tool_call>',
    };
  }
  if (lower.includes("lost in thought")) {
    // Small models sometimes reason and then stop, with no answer after it.
    return { reasoning: "Let me weigh this up carefully before answering.", text: "" };
  }
  if (lower.includes("stubborn")) {
    // Some models (qwen3-vl) think whatever the switch says, and send the raw tag with it.
    return {
      reasoning: "<think>\nThis model thinks whatever the switch says.",
      text: "Thought about it anyway.",
    };
  }
  if (lower.includes("think")) {
    return {
      reasoning: "The owner wants me to reason first. I'll weigh it briefly, then answer.",
      text: "Having thought it over: yes, that plan holds up.",
    };
  }
  if (lower.includes("get stuck")) {
    return { text: "Let me look into that", hang: true };
  }
  if (lower.includes("take your time")) {
    return { text: "Sorry to keep you waiting. Here I am.", waitMs: 4500 };
  }
  if (lower.includes("slow")) {
    return { text: Array.from({ length: 120 }, (_, i) => `word${i}`).join(" "), pauseMs: 40 };
  }
  return {
    text: text
      ? `You said: ${text}. I'm the fake model, so I can only echo, but the pipes all work.`
      : "I'm the fake model. Ask me anything.",
  };
};
