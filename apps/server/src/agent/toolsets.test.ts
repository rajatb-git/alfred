import { TOOL } from "@alfred/shared";
import type { UIMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chatRoutes, stopReply } from "../chat/route";
import { clearAccessTokens } from "../google/client";
import { setConsentOverride } from "../google/consent-override";
import { setGoogleFetch } from "../google/http";
import { googleRoutes } from "../google/routes";
import { deleteFact, listFacts } from "../memory/store";
import { setModelOverride } from "../models/registry";
import { installFakeGoogle } from "../testing/fake-google-world";
import { createHarness, type Harness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, type ScriptStep, scriptedModel, systemText } from "../testing/mock-model";
import { readChunks, toAssistantMessage, userMessage } from "../testing/stream";
import "../tools";
import { createAlfredAgent } from "./alfred";

/** What the model was given at each step: its tools, what use_tools can load, and so on. */
let steps: { tools: string[]; groups: string; system: string; last: string; all: string }[] = [];

/** Plays these steps in order, then says "Done.". */
function play(...script: ScriptStep[]) {
  setModelOverride(
    scriptedModel((prompt, options) => {
      steps.push({
        tools: (options.tools ?? []).map((tool) => tool.name),
        groups: JSON.stringify(options.tools?.find((tool) => tool.name === TOOL.useTools)),
        system: systemText(prompt),
        last: JSON.stringify(prompt.at(-1)),
        all: JSON.stringify(prompt),
      });
      return script.shift() ?? { text: "Done." };
    }),
    [FAKE_MODEL_INFO],
  );
}

const call = (toolName: string, input: unknown): ScriptStep => ({
  toolCalls: [{ toolName, input }],
});

async function setup({ google = true } = {}) {
  const h = await createHarness({
    agents: { alfred: createAlfredAgent() },
    routes: [chatRoutes, googleRoutes],
  });
  if (google) {
    installFakeGoogle(h.services.config);
    clearAccessTokens();
    const { url } = await (await h.request("/api/google/connect")).json();
    await h.request(url);
  }
  return h;
}

async function send(h: Harness, messages: UIMessage[], more: string[] = []) {
  const res = await h.request(
    "/api/chat",
    json({
      id: "thread-tools",
      messages,
      modelId: FAKE_MODEL_INFO.id,
      timezone: "Europe/London",
      toolsets: ["web", "gmail", "calendar", "tasks", "home", "files", "memory", ...more],
    }),
  );
  return toAssistantMessage(await readChunks(res));
}

const some = (tools: string[], prefix: string) => tools.some((name) => name.startsWith(prefix));

beforeEach(() => {
  steps = [];
});

afterEach(() => {
  setModelOverride(null);
  setGoogleFetch(null);
  setConsentOverride(null);
});

describe("tools on demand", () => {
  it("has a group ready when a message names what it's for", async () => {
    const h = await setup();
    play();
    await send(h, [userMessage("Remind me at 6 to call Mom")], ["reminders"]);
    // Asked outright, there's nothing else to choose from at first.
    expect(steps[0]!.tools).toContain(TOOL.remindersAdd);
    expect(steps[0]!.tools.every((name) => name.startsWith("reminders_"))).toBe(true);
    expect(steps[0]!.last).toContain("You have these tools now: reminders_*");
    steps = [];
    play();
    await send(h, [userMessage("Remind me what my reminders are")], ["reminders"]);
    expect(steps[0]!.tools).toEqual(expect.arrayContaining([TOOL.remindersList, TOOL.webSearch]));
    steps = [{ tools: [], groups: "", system: "", last: "", all: "" }];
    play();
    await send(h, [userMessage("What's the capital of Peru?")], ["reminders"]);
    expect(steps[1]!.tools).not.toContain(TOOL.remindersAdd);
  });

  it("keeps what they ask him to remember, also when he only says that he did", async () => {
    const h = await setup();
    const asked = "Remember that I teach Year 9 English, and my day ends at 3:30 PM.";
    play({ text: "Understood. I have saved that information." });
    await send(h, [userMessage(asked)]);
    // Memory is all he's offered at first.
    expect(steps.map(({ tools }) => tools)).toEqual([[TOOL.remember]]);
    const kept = async () => (await listFacts(h.services.db)).map(({ fact }) => fact);
    const inTheirWords = "In their words: “I teach Year 9 English, and my day ends at 3:30 PM.”";
    expect(await kept()).toEqual([inTheirWords]);
    play({ text: "Okay." });
    await send(h, [userMessage("Remember I parked on level 3, spot 42")]);
    expect((await kept()).at(-1)).toBe("In their words: “I parked on level 3, spot 42”");
    // Neither of these asks him to keep anything.
    for (const other of ["remember that Thai place, what was it called?", "remember the milk"]) {
      steps = [];
      play({ text: "Do you mean Lotus?" });
      await send(h, [userMessage(other)]);
      expect(steps[0]!.tools.length, other).toBeGreaterThan(1);
    }
    await deleteFact(h.services.db, (await listFacts(h.services.db)).at(-1)!.id);
    play(call(TOOL.remember, { fact: "The owner has a dog called Biscuit" }));
    await send(h, [userMessage("remember that my dog is called Biscuit")]);
    expect(await kept()).toEqual([inTheirWords, "The owner has a dog called Biscuit"]);
  });

  it("is sent back, twice at most, when he says he did something and called no tool", async () => {
    const h = await setup();
    const says = { text: "I have added the milk to your list." };
    play(says, says, says, says);
    await send(h, [userMessage("Add milk to my shopping list")]);
    expect(steps).toHaveLength(3);
    expect(steps[1]!.last).toContain("You called no tool for that");
    // What he writes in the answer itself is done by writing it.
    steps = [];
    play({ text: "I've added it. Dear all, the trip costs $40 a head." });
    await send(h, [userMessage("Can you make this letter say what the trip costs?")]);
    expect(steps).toHaveLength(1);
  });

  it("isn't told to call the tool again once he has called it", async () => {
    const h = await setup();
    const says = { text: "I have added the milk to your list." };
    play(
      call(TOOL.useTools, { groups: ["tasks"] }),
      says,
      call(TOOL.tasksAdd, { title: "Milk" }),
      says,
    );
    await send(h, [userMessage("Add milk to my shopping list")]);
    expect(steps[2]!.last).toContain("nothing has been done");
    expect(steps[3]!.last).toContain("tool-result");
    expect(steps[3]!.all).not.toContain("nothing has been done");
    expect(steps).toHaveLength(4);
  });

  it("stops at an error, and does nothing more that nobody sees", async () => {
    const h = await setup();
    let step = 0;
    setModelOverride(
      scriptedModel(() => {
        step++;
        if (step === 1) return call(TOOL.useTools, { groups: ["tasks"] });
        if (step === 2) throw new Error("terminated");
        return call(TOOL.tasksAdd, { title: `Milk ${step}` });
      }),
      [FAKE_MODEL_INFO],
    );
    await send(h, [userMessage("Add milk to my shopping list")]);
    await stopReply("thread-tools");
    expect(step).toBe(2);
  });

  it("offers only the small tools, and lists the rest in a line each", async () => {
    const h = await setup();
    play();
    await send(h, [userMessage("thanks")]);
    expect(steps[0]!.tools).toEqual(
      expect.arrayContaining([TOOL.webSearch, TOOL.remember, TOOL.readAttachment, TOOL.useTools]),
    );
    expect(steps[0]!.tools).toContain("skill");
    expect(some(steps[0]!.tools, "gmail_")).toBe(false);
    expect(some(steps[0]!.tools, "calendar_")).toBe(false);
    expect(steps[0]!.groups).toContain("- gmail: ");
    expect(steps[0]!.system).not.toContain("Search before reading");
    // Home Assistant isn't connected, so there's nothing to load.
    expect(steps[0]!.groups).not.toContain("- home: ");
  });

  it("loads a group, with its notes, for the rest of the chat", async () => {
    const h = await setup();
    play(call(TOOL.useTools, { groups: ["gmail"] }));
    const question = userMessage("anything new in my inbox?");
    const answer = await send(h, [question]);
    expect(steps[1]!.tools).toContain(TOOL.gmailSearch);
    expect(some(steps[1]!.tools, "calendar_")).toBe(false);
    expect(steps[1]!.last).toContain("Search before reading");
    // They come after the ones that were there, so Ollama needn't read those again.
    const before = steps[0]!.tools.slice(0, steps[0]!.tools.indexOf(TOOL.useTools) + 1);
    expect(steps[1]!.tools.slice(0, before.length)).toEqual(before);

    await send(h, [question, answer, userMessage("and the one from Mum?")]);
    expect(steps[2]!.tools).toContain(TOOL.gmailSearch);
    expect(some(steps[2]!.tools, "calendar_")).toBe(false);
  });

  it("doesn't run a tool called before its group is loaded, but has it ready next", async () => {
    const h = await setup();
    play(call(TOOL.gmailSearch, { query: "is:unread" }), call(TOOL.gmailSearch, { query: "x" }));
    await send(h, [userMessage("anything new in my inbox?")]);
    expect(steps[1]!.last).toContain("not found");
    expect(steps[1]!.tools).toContain(TOOL.gmailSearch);
    expect(steps[2]!.last).not.toContain("not found");
  });

  it("loads nothing when a group is named wrong, and says so", async () => {
    const h = await setup();
    play(call(TOOL.useTools, { groups: ["email"] }));
    await send(h, [userMessage("anything new in my inbox?")]);
    expect(steps[1]!.last).toMatch(/gmail.+calendar/);
    expect(steps[1]!.tools).not.toContain(TOOL.gmailSearch);
  });

  it("still runs a tool the owner approves later", async () => {
    const h = await setup();
    const mail = { to: ["sam@example.com"], subject: "Hello", body: "Lunch?" };
    play(call(TOOL.useTools, { groups: ["gmail"] }), call(TOOL.gmailSend, mail));
    const question = userMessage("ask Sam to lunch");
    const asked = await send(h, [question]);
    const approved = {
      ...asked,
      parts: asked.parts.map((part) =>
        "state" in part && part.state === "approval-requested"
          ? {
              ...part,
              state: "approval-responded",
              approval: { ...part.approval, approved: true },
            }
          : part,
      ),
    } as UIMessage;
    expect(JSON.stringify(approved)).toContain("approval-responded");
    await send(h, [question, approved]);
    // The fake Gmail's id for the mail it sent.
    expect(steps.at(-1)!.last).toContain('"id":"m-');
  });

  it("has nothing to load when nothing is connected", async () => {
    const h = await setup({ google: false });
    play();
    await send(h, [userMessage("hello")]);
    expect(steps[0]!.tools).toContain(TOOL.webSearch);
    expect(steps[0]!.tools).not.toContain(TOOL.useTools);
    expect(steps[0]!.system).not.toContain(TOOL.useTools);
  });
});
