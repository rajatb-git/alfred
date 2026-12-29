import { type PhoneAction, saidNo, saidYes, TOOL } from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAlfredAgent } from "../agent/alfred";
import { buildInstructions } from "../agent/instructions";
import { setHomeFetch } from "../home/connection";
import { homeRoutes } from "../home/routes";
import { setModelOverride } from "../models/registry";
import { createFakeHomeAssistant, type FakeHomeAssistant } from "../testing/fake-home-assistant";
import { defaultFakeScript } from "../testing/fake-script";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel, systemText } from "../testing/mock-model";
import { getThread, listMessages } from "../threads/store";
import "../tools";
import { rounded } from "./out-loud";
import { describeAction, voiceKeyRoutes } from "./routes";

const TOKEN = "ha-long-lived-token";
let home: FakeHomeAssistant;

beforeEach(() => {
  home = createFakeHomeAssistant({ token: TOKEN });
  setHomeFetch(home.fetch);
  setModelOverride(scriptedModel(defaultFakeScript), [FAKE_MODEL_INFO]);
});

afterEach(() => {
  vi.useRealTimers();
  setHomeFetch(null);
  setModelOverride(null);
});

async function setup(who: "voice" | "phone" = "voice") {
  const h = await createHarness({
    agents: { alfred: createAlfredAgent() },
    routes: [homeRoutes, voiceKeyRoutes],
  });
  const connected = await h.request("/api/home", {
    ...json({ url: "http://homeassistant.local:8123", token: TOKEN }),
    method: "PUT",
  });
  expect(connected.status).toBe(200);
  const { key } = (await (await h.request(`/api/${who}-key`, { method: "POST" })).json()) as {
    key: string;
  };
  // Home Assistant and the phone have no session, only the key.
  const say = async (text: string, conversationId = "01JVOICE", more: object = {}) => {
    const res = await h.anonymous("/api/voice/turn", {
      ...json({ text, conversationId, timezone: "America/Chicago", ...more }),
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    });
    expect(res.status).toBe(200);
    return (await res.json()) as {
      speech: string;
      continueConversation: boolean;
      needsOk: boolean;
      actions: PhoneAction[];
      answerId?: string;
      heardNow?: string[];
    };
  };
  return { h, key, say };
}

describe("on the phone, with the hands full", () => {
  it("answers when a tool was called in a way it doesn't take", async () => {
    const { say } = await setup("phone");
    let asked = 0;
    setModelOverride(
      scriptedModel(() =>
        asked++
          ? { text: "Who is it for? I need their whole name." }
          : { toolCalls: [{ toolName: TOOL.phoneText, input: { to: "J", text: "I'm late" } }] },
      ),
      [FAKE_MODEL_INFO],
    );
    const answer = await say("text J I'm late", "phone-j", { notifications: [] });
    expect(answer).toMatchObject({ actions: [], needsOk: false });
  });

  it("takes anything from whoever cut in on a message, and only an answer otherwise", async () => {
    const { say } = await setup("phone");
    const offered: string[][] = [];
    setModelOverride(
      scriptedModel((_prompt, options) => {
        offered.push((options.tools ?? []).map(({ name }) => name));
        return { text: "It's nine." };
      }),
      [FAKE_MODEL_INFO],
    );
    const readOut = "Sam on WhatsApp: asks where you are. Would you like to answer?";
    await say("what time is it", "phone-cut", { notifications: [], readOut, cutIn: true });
    expect(offered[0]!.length).toBeGreaterThan(1);
    offered.length = 0;
    await say("what time is it", "phone-other", { notifications: [], readOut });
    expect(offered[0]).toEqual([TOOL.phoneText]);
  });
});

describe("the voice key", () => {
  it("lets Home Assistant in with it and only with it, until it's removed", async () => {
    const { h, key } = await setup();
    const check = (authorization?: string) =>
      h.anonymous("/api/voice/check", { headers: authorization ? { authorization } : {} });
    expect((await check()).status).toBe(401);
    expect((await check("Bearer alfred_wrong")).status).toBe(401);
    expect((await check(`Bearer ${key}`)).status).toBe(204);
    expect((await (await h.request("/api/voice-key")).json()).createdAt).toBeTruthy();

    await h.request("/api/voice-key", { method: "DELETE" });
    expect((await check(`Bearer ${key}`)).status).toBe(401);
    // The key can't make or read keys; that needs a signed-in session.
    expect((await h.anonymous("/api/voice-key", { method: "POST" })).status).toBe(401);
  });
});

describe("talking to Alfred through Home Assistant", () => {
  it("answers in a chat of its own, and does what it can straight away", async () => {
    const { h, say } = await setup();
    const reply = await say("turn on the lounge lamp");
    expect(reply.speech.length).toBeGreaterThan(0);
    expect(reply.speech).not.toMatch(/[*#`]/);
    expect(home.entity("light.lounge_lamp")?.state).toBe("on");
    expect(await getThread(h.services.db, "voice-01JVOICE")).toMatchObject({
      title: "Voice: turn on the lounge lamp",
      status: "archived",
    });
  });

  it("doesn't say half an answer as if it were a whole one", async () => {
    const { say } = await setup();
    let asked = 0;
    setModelOverride(
      scriptedModel(() => {
        if (asked++) throw new Error("terminated");
        return {
          text: "The capital of Peru is",
          toolCalls: [{ toolName: TOOL.useTools, input: { groups: ["home"] } }],
        };
      }),
      [FAKE_MODEL_INFO],
    );
    const { speech, continueConversation } = await say("what is the capital of Peru");
    expect(speech).toMatch(/^Sorry, I got cut off part way\./);
    expect(continueConversation).toBe(false);
  });

  it("asks out loud before unlocking, and a yes unlocks", async () => {
    const { say } = await setup();
    const asked = await say("unlock the front door");
    expect(asked).toEqual({ speech: expect.stringMatching(/\?$/), continueConversation: true });
    expect(home.entity("lock.front_door")?.state).toBe("locked");

    await say("Yes please");
    expect(home.entity("lock.front_door")?.state).toBe("unlocked");
    expect(home.calls.filter((call) => call.service === "unlock")).toHaveLength(1);
  });

  it("anything but a plain yes leaves the door locked", async () => {
    const { say } = await setup();
    await say("unlock the front door", "01JNO");
    const after = await say("no, leave it", "01JNO");
    expect(home.entity("lock.front_door")?.state).toBe("locked");
    expect(after).toEqual({
      speech: "Okay, I won't unlock the front door.",
      continueConversation: false,
    });
    // Something else than a yes or a no is a new request, and a later yes is to nothing.
    await say("unlock the front door", "01JELSE");
    await say("okay, hold on, good evening", "01JELSE");
    await say("yes", "01JELSE");
    expect(home.entity("lock.front_door")?.state).toBe("locked");
  });

  it("refuses a conversation id that isn't one", async () => {
    const { h, key } = await setup();
    const res = await h.anonymous("/api/voice/turn", {
      ...json({ text: "hello", conversationId: "../../etc" }),
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    });
    expect(res.status).toBe(400);
  });
});

describe("talking to Alfred on the phone", () => {
  it("starts directions there, to home by Home Assistant's zone or to an address", async () => {
    const { say } = await setup("phone");
    const { actions, needsOk } = await say("navigate to home");
    expect(needsOk).toBe(false);
    expect(actions).toEqual([{ do: "navigate", to: "41.9434,-87.6553", by: "car" }]);
    const there = await say("navigate to 12 mill lane, springfield");
    // Only this answer's directions, not the ones before.
    expect(there.actions).toEqual([{ do: "navigate", to: "12 mill lane, springfield", by: "car" }]);
  });

  it("reads a text back before it goes, and sends it once after a yes", async () => {
    const { say } = await setup("phone");
    const asked = await say("text 5550100199 Running late, sorry");
    expect(asked).toMatchObject({
      speech: expect.stringMatching(
        /^Your text message to 5550100199: Running late, sorry\. .*send it\?$/,
      ),
      needsOk: true,
      actions: [],
    });
    const number = "5550100199";
    expect((await say("yes")).actions).toEqual([
      { do: "text", number, name: number, text: "Running late, sorry" },
    ]);
    expect((await say("good evening")).actions).toEqual([]);

    await say("text 5550100199 Never mind", "01JNO");
    expect((await say("no", "01JNO")).actions).toEqual([]);
  });

  it("reads and answers messages, with a yes, and never without one to answer", async () => {
    const { h, say, key } = await setup("phone");
    const one = { key: "0|com.whatsapp|1", app: "WhatsApp", from: "Sam Carter", isMessage: true };
    const notifications = [
      { ...one, texts: ["Are you close?", "Table is ready"], canReply: true },
      { ...one, key: "x", app: "Bank", from: "Card used", texts: ["$5"], isMessage: false },
    ].map((n) => ({ canReply: false, ...n }));

    let seen = "";
    setModelOverride(
      scriptedModel((prompt, options) => {
        seen = JSON.stringify(prompt);
        return defaultFakeScript(prompt, options);
      }),
      [FAKE_MODEL_INFO],
    );
    await say("good evening", "01JMSG", { notifications });
    // They only reach the model when they're asked about.
    expect(seen).not.toContain("Table is ready");
    const read = await say("read my messages", "01JMSG", { notifications });
    // What it's about, and as it was written only when they ask for that.
    expect(read.speech).toBe("Sam Carter on WhatsApp: writes about ready.");
    // So he doesn't tell of it by himself a moment later.
    expect(read.heardNow).toEqual([one.key]);
    const exact = await say("read my messages word for word", "01JMSG", { notifications });
    expect(exact.speech).toBe("Sam Carter on WhatsApp: Are you close? Table is ready.");
    expect(seen).toContain("Table is ready");
    expect(seen).not.toContain("Card used");

    const readOut = "Sam Carter on WhatsApp: Table is ready. Would you like to answer?";
    const asked = await say("tell Sam Two minutes away", "01JANS", { notifications, readOut });
    expect(asked).toMatchObject({
      speech: expect.stringMatching(
        /^Your answer to Sam Carter on WhatsApp: Two minutes away\. .*send it\?$/,
      ),
      needsOk: true,
    });
    expect((await say("yes", "01JANS", { notifications })).actions).toEqual([
      { do: "reply", key: one.key, name: "Sam Carter", text: "Two minutes away" },
    ]);
    const told = "Sam Carter on WhatsApp: asks if you're close. Would you like to answer?";
    // Said to "Would you like to answer?", these ask for the words, and a yes after them doesn't
    // answer for the owner.
    for (const text of [
      "yes, read it",
      "No, read it to me",
      "tell me what it says",
      "what's it say",
    ]) {
      expect(
        (await say(text, "01JYESREAD", { notifications, readOut: told })).speech,
        text,
      ).toMatch(/^Are you close\?.* Would you like to answer\?$/);
      expect((await say("yes", "01JYESREAD", { notifications })).speech).toBe("What should I say?");
    }
    await say("read it", "01JNOREAD", { notifications, readOut: told });
    expect((await say("no thanks", "01JNOREAD", { notifications })).speech).toBe(
      "Okay, I'll leave it.",
    );
    // Someone else whose name starts the same, first in the list.
    const other = {
      ...one,
      key: "o",
      from: "Sam",
      texts: ["The party is on Friday"],
      canReply: true,
    };
    const both = { notifications: [other, ...notifications], readOut: told };
    expect((await say("what does it say?", "01JBOTHS", both)).speech).toMatch(/^Are you close\?/);
    // None of these ask for the words, and a no is a no.
    expect((await say("no, don't read it out", "01JDONT", both)).speech).toBe(
      "Okay, I'll leave it.",
    );
    for (const answer of ["tell Sam I'll read it tonight", "tell Sam that's exactly right"]) {
      expect((await say(answer, "01JTELL", both)).speech, answer).not.toMatch(/Are you close/);
    }
    // And what he left out can be asked about.
    await say("is the table ready?", "01JASKT", both);
    expect(seen).toContain("They've just been told of this message from Sam Carter");
    const written = await say("what does it say?", "01JFULL", { notifications, readOut: told });
    expect(written).toMatchObject({
      speech: "Are you close? Table is ready. Would you like to answer?",
      continueConversation: true,
    });
    // For one that comes in by itself, the phone asks what it's about.
    const gist = await h.anonymous("/api/voice/gist", {
      ...json({ from: "Sam", texts: ["The table by the window is ready"] }),
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    });
    expect(await gist.json()).toEqual({ gist: "writes about ready." });
    // What he read out by himself is in the chat, before what it was answered with.
    const chat = await listMessages(h.services.db, "voice-01JANS");
    expect(JSON.stringify(chat[0]!.content)).toContain("Table is ready");

    // To someone else, or when they insist, it's a text.
    const text = await say("tell 5550100199 Hello", "01JSMS", { notifications });
    expect(text.speech).toMatch(/^Your text message to 5550100199: Hello\./);
    const nobody = await say("tell Zelda Hello", "01JNOB", { notifications });
    expect(nobody).toMatchObject({ needsOk: false, actions: [] });
    // Without access to the notifications, there are none to read.
    await say("read my messages", "01JOFF");
    expect(seen).toContain("can't see the phone's notifications");
  });

  it("looks at the screen when asked about it, and keeps nothing of the picture", async () => {
    const { h, say } = await setup("phone");
    const picture = Buffer.from("a picture").toString("base64");
    const screen = { picture, text: "Thai Basil\n12 Mill Lane\n4.6 (812)", app: "Maps" };
    let seen = "";
    setModelOverride(
      scriptedModel((prompt, options) => {
        seen = JSON.stringify(prompt);
        return seen.includes("This is the screen of a phone")
          ? { text: "A Thai restaurant with a green front." }
          : defaultFakeScript(prompt, options);
      }),
      [{ ...FAKE_MODEL_INFO, capabilities: { ...FAKE_MODEL_INFO.capabilities, vision: true } }],
    );
    await say("what's on my screen", "01JSEE", { screen, canSeeScreen: true });
    expect(seen).toContain("12 Mill Lane");
    expect(seen).toContain("A Thai restaurant with a green front.");
    const chat = JSON.stringify(await listMessages(h.services.db, "voice-01JSEE"));
    expect(chat).toContain("12 Mill Lane");
    expect(chat).not.toContain(picture);

    await say("what's on my screen", "01JNOT", { canSeeScreen: false });
    expect(seen).toContain("isn't allowed to see the phone's screen");
    await say("what's on my screen", "01JHID", { screen: { app: "Bank" }, canSeeScreen: true });
    expect(seen).toContain("Some apps, such as banks, hide it");
  });

  it("starts the prompt the same whatever the time or the screen, so Ollama needn't read it again", async () => {
    const { say } = await setup("phone");
    let start = "";
    let rest = "";
    setModelOverride(
      scriptedModel((prompt, options) => {
        start = JSON.stringify([prompt[0], options.tools]);
        rest = JSON.stringify(prompt.slice(1));
        return { text: "Good evening." };
      }),
      [FAKE_MODEL_INFO],
    );
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-09T03:00:00Z") });
    try {
      await say("good evening", "01JNINE");
      const before = start;
      expect(rest).toContain("[It is now Friday, January 8, 2027 at 9:00 PM CST");
      vi.setSystemTime(new Date("2027-01-09T03:07:00Z"));
      await say("good evening", "01JSEVEN", { screen: { app: "Maps", text: "Thai Basil" } });
      expect(start).toBe(before);
      expect(rest).toContain("9:07 PM");
      expect(rest).toContain("Thai Basil");
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends only what was read back, to whom it was read back", async () => {
    const { say } = await setup("phone");
    const from = (name: string) => ({
      key: name,
      app: "WhatsApp",
      from: name,
      texts: ["Hi"],
      isMessage: true,
      canReply: true,
    });
    const sam = { notifications: [from("Sam Carter")] };
    const asked = await say("tell Sam On my way", "01JWHO", sam);
    expect(asked.speech).toMatch(/^Your answer to Sam Carter on WhatsApp: On my way\./);
    // "Yeah, but" isn't a yes.
    expect((await say("yeah, but make it 7", "01JWHO", sam)).actions).toEqual([]);

    // Sam's message is gone before the yes, so it would go another way: he asks again.
    await say("tell Sam On my way", "01JGONE", sam);
    const other = { notifications: [from("Sam Reed"), from("Samantha Lee")] };
    expect(await say("yes", "01JGONE", other)).toMatchObject({
      speech: "Your answer to Sam Reed on WhatsApp: On my way. Should I send it?",
      needsOk: true,
      actions: [],
    });
    expect((await say("yes", "01JGONE", other)).actions).toMatchObject([{ name: "Sam Reed" }]);

    // Two of them: he asks which, and listens for it.
    const both = { notifications: [from("Sam Reed"), from("Sam Carter")] };
    expect(await say("tell Sam On my way", "01JBOTH", both)).toMatchObject({
      needsOk: false,
      actions: [],
      continueConversation: true,
    });
  });

  it("doesn't let one action hide another, or what he can't do", async () => {
    const { say } = await setup("phone");
    let calls: { toolName: string; input: object }[] = [];
    let says = "I sent it to them on WhatsApp.";
    setModelOverride(
      scriptedModel((prompt) =>
        prompt.at(-1)?.role === "tool" || !calls.length ? { text: says } : { toolCalls: calls },
      ),
      [FAKE_MODEL_INFO],
    );
    const whatsapp = (to: string) => ({
      toolName: "phone_text",
      input: { to, text: "On my way", via: "whatsapp" },
    });
    // Messages are read, and the WhatsApp is still told of.
    const sam = {
      key: "s",
      app: "Messages",
      from: "Sam",
      texts: ["Running late"],
      isMessage: true,
    };
    calls = [{ toolName: "phone_notifications", input: {} }, whatsapp("5550100199")];
    const both = await say("read my messages and send 5550100199 a WhatsApp", "01JREAD", {
      notifications: [{ ...sam, canReply: true }],
    });
    expect(both.speech).toMatch(/Running late.*I can't press send in WhatsApp/s);

    // Asked about it afterwards, he hasn't sent it.
    calls = [];
    says = "Yes, I sent the message on WhatsApp.";
    expect((await say("did you send it?", "01JREAD")).speech).toMatch(/^I can't do that myself/);

    // Only the last of two would be on the screen.
    calls = [whatsapp("5550100199"), whatsapp("5550100122")];
    const two = await say("send both a WhatsApp saying on my way", "01JTWO");
    expect(two.speech).toMatch(/one WhatsApp message at a time/);
    expect(two.actions).toHaveLength(1);

    calls = [whatsapp("the family group")];
    says = "I can't start a message to a group.";
    expect(await say("send the family group a WhatsApp", "01JFAM")).toMatchObject({
      speech: says,
      actions: [],
    });

    // The second alarm wasn't set, so he goes on.
    calls = [{ toolName: "phone_alarm", input: { time: "20:00" } }];
    says = "What about tomorrow?";
    const half = await say("set an alarm for 8 tonight and 8 tomorrow morning", "01JHALF");
    expect(half.speech).toBe(says);
    // It isn't about a new one, whatever the model makes of it.
    calls = [{ toolName: "phone_timer", input: { minutes: 10 } }];
    expect((await say("stop the ten minute timer", "01JSTOP")).actions).toEqual([
      { do: "clock", show: "timers" },
    ]);
  });

  it("reads an emoji out before the yes, and leaves it out of what he says", async () => {
    const { say } = await setup("phone");
    let first = true;
    setModelOverride(
      scriptedModel(() => {
        if (!first) return { text: "Good evening! 🎩✨" };
        first = false;
        const input = { to: "5550100199", text: "👍" };
        return { toolCalls: [{ toolName: "phone_text", input }] };
      }),
      [FAKE_MODEL_INFO],
    );
    expect((await say("text 5550100199 a thumbs up", "01JEMO")).speech).toBe(
      "Your text message to 5550100199: an emoji. Should I send it?",
    );
    expect((await say("good evening", "01JEVE")).speech).toBe("Good evening!");
  });

  it("opens a new WhatsApp message without a yes, and never says that it's sent", async () => {
    const { say } = await setup("phone");
    const input = { to: "5550100199", text: "Happy birthday!", via: "whatsapp" };
    setModelOverride(
      scriptedModel((prompt) =>
        prompt.at(-1)?.role === "tool"
          ? { text: "I've sent it." }
          : { toolCalls: [{ toolName: "phone_text", input }] },
      ),
      [FAKE_MODEL_INFO],
    );
    const opens = [
      { do: "whatsapp", number: "5550100199", name: "5550100199", text: "Happy birthday!" },
    ];
    const ask = "send 5550100199 a WhatsApp saying happy birthday";
    expect(await say(ask, "01JWAPP")).toMatchObject({
      speech:
        "I can't press send in WhatsApp, so I'm opening your message to 5550100199 there for you to send.",
      needsOk: false,
      actions: opens,
    });

    // To someone who has just written there it's an answer, which goes by itself after a yes.
    const one = { key: "w", app: "WhatsApp", from: "5550100199", texts: ["Hi"], isMessage: true };
    const notifications = [{ ...one, canReply: true }];
    const asked = await say(ask, "01JWANS", { notifications });
    expect(asked).toMatchObject({ needsOk: true, actions: [] });
    expect(asked.speech).toMatch(/^Your answer to 5550100199 on WhatsApp: Happy birthday!/);
    expect((await say("yes", "01JWANS", { notifications })).actions).toMatchObject([
      { do: "reply", key: "w" },
    ]);

    // Their message is gone before the yes, so that yes was for something else.
    await say(ask, "01JWGONE", { notifications });
    expect(await say("yes", "01JWGONE")).toMatchObject({
      speech: "Your WhatsApp message to 5550100199: Happy birthday! Should I send it?",
      needsOk: true,
      actions: [],
    });
    expect((await say("yes", "01JWGONE")).actions).toEqual(opens);
  });

  it("asks about each of two texts, whatever they say to the first", async () => {
    const { say } = await setup("phone");
    const to = ["5550100111", "5550100122"];
    setModelOverride(
      scriptedModel((prompt) =>
        prompt.at(-1)?.role === "tool"
          ? { text: "All right." }
          : {
              toolCalls: to.map((number) => ({
                toolName: "phone_text",
                input: { to: number, text: "Running late" },
              })),
            },
      ),
      [FAKE_MODEL_INFO],
    );
    const first = await say("text both that I'm late", "01JTWO");
    expect(first.speech).toMatch(/^Your text message to 5550100111/);
    const second = await say("no", "01JTWO");
    expect(second).toMatchObject({ needsOk: true, actions: [] });
    expect(second.speech).toMatch(/Your text message to 5550100122/);
    expect((await say("yes", "01JTWO")).actions).toMatchObject([{ number: "5550100122" }]);
  });

  it("reads the messages and then asks about the answer that came with them", async () => {
    const { say } = await setup("phone");
    const texts = ["See https://example.com/a?b=1", "ok?"];
    const sam = { key: "s", app: "WhatsApp", from: "Sam", texts, isMessage: true, canReply: true };
    const call = (toolName: string, input: object) => ({ toolName, input });
    const to = { to: "Sam", text: "On my way" };
    setModelOverride(
      scriptedModel(() => ({
        toolCalls: [call("phone_notifications", {}), call("phone_text", to)],
      })),
      [FAKE_MODEL_INFO],
    );
    const both = await say("read my messages and tell Sam I'm on my way", "01JBOTHS", {
      notifications: [sam],
    });
    expect(both).toMatchObject({ needsOk: true, continueConversation: true });
    expect(both.speech).toBe(
      "Sam on WhatsApp: See a link. ok? Your answer to Sam on WhatsApp: On my way. Should I send it?",
    );
  });

  it("knows what wasn't done, whatever went well before", async () => {
    const { say } = await setup("phone");
    let next: { text: string } | { toolCalls: { toolName: string; input: object }[] };
    setModelOverride(
      scriptedModel((prompt) => (prompt.at(-1)?.role === "tool" ? { text: "Set." } : next)),
      [FAKE_MODEL_INFO],
    );
    next = { toolCalls: [{ toolName: "phone_timer", input: { minutes: 10 } }] };
    await say("ten minute timer", "01JAFT");
    for (const text of ["I've told Sam.", "Sam knows you're late.", "Sure!"]) {
      next = { text };
      expect((await say("text Sam I'm late", "01JAFT")).speech, text).toMatch(/nothing was done/);
    }
    // These are about something else, and true.
    const answers = [
      ["When did she send it?", "It was sent yesterday at 4 PM."],
      ["What about my dentist appointment?", "It was cancelled by the clinic."],
      ["is the timer running", "Yes, I've set it for ten minutes."],
      ["thanks", "You're welcome."],
    ];
    for (const [question, text] of answers) {
      next = { text: text! };
      expect((await say(question!, "01JAFT")).speech).toBe(text);
    }
  });

  it("doesn't say it was sent when it was declined or never arrived", async () => {
    const { say } = await setup("phone");
    let says = "";
    const text = {
      toolCalls: [{ toolName: "phone_text", input: { to: "5550100199", text: "Hi" } }],
    };
    setModelOverride(
      scriptedModel((prompt) => {
        const heard = JSON.stringify(prompt.at(-1));
        return heard.includes("text them") ? text : { text: says };
      }),
      [FAKE_MODEL_INFO],
    );
    says = "I've already sent it.";
    await say("text them hi", "01JDECL", { lastAnswer: "" });
    expect((await say("yes but in French", "01JDECL")).speech).toMatch(/nothing was done/);

    says = "Sent.";
    const asked = await say("text them hi", "01JLOST", { lastAnswer: "" });
    const sent = await say("yes", "01JLOST", { lastAnswer: asked.answerId });
    expect(sent.actions).toHaveLength(1);
    says = "Yes, I've sent it.";
    // It arrived, and then it didn't.
    expect((await say("did it go?", "01JLOST", { lastAnswer: sent.answerId })).speech).toBe(says);
    const again = await say("text them hi", "01JLOST", {});
    await say("yes", "01JLOST", { lastAnswer: again.answerId });
    const lost = await say("did it go?", "01JLOST", { lastAnswer: again.answerId });
    expect(lost.speech).toMatch(/nothing was done/);
  });

  it("answers a group only when it's named or was read out", async () => {
    const { say } = await setup("phone");
    const club = {
      key: "g",
      app: "WhatsApp",
      from: "5550100177 in Mom's Book Club",
      group: "Mom's Book Club",
      texts: ["5550100177: Chapter five?"],
      isMessage: true,
      canReply: true,
    };
    const notifications = [club];
    const own = await say("tell 5550100177 Hello", "01JGRP", { notifications });
    // They wrote in the group, so he asks who it's for.
    expect(own).toMatchObject({ needsOk: false, continueConversation: true });
    const readOut = `${club.from} on WhatsApp: Chapter five? Would you like to answer?`;
    const more = { notifications, readOut };
    expect((await say("tell 5550100177 Six", "01JGRO", more)).speech).toMatch(
      /^Your answer in the group Mom's Book Club on WhatsApp, for everyone there: Six\./,
    );
  });

  it("takes no yes from a locked phone", async () => {
    const { say } = await setup("phone");
    await say("unlock the front door", "01JLOCK");
    expect(await say("yes", "01JLOCK", { isLocked: true })).toMatchObject({
      speech: "Unlock your phone first. Should I unlock the front door?",
      needsOk: true,
    });
    expect(home.entity("lock.front_door")?.state).toBe("locked");
    await say("yes", "01JLOCK");
    expect(home.entity("lock.front_door")?.state).toBe("unlocked");
  });

  it("knows that what was cut short wasn't done", async () => {
    const { h, say } = await setup("phone");
    const chat = async () => JSON.stringify(await listMessages(h.services.db, "voice-01JCUT"));
    const first = await say("navigate to home", "01JCUT", { lastAnswer: "" });
    expect(first.actions).toHaveLength(1);
    await say("good evening", "01JCUT", { lastAnswer: first.answerId });
    expect(await chat()).not.toContain("NOT DONE");
    // The phone never got this one, or dropped it.
    const second = await say("navigate to 12 mill lane", "01JCUT", { lastAnswer: "ans_before" });
    expect(second.actions).toHaveLength(1);
    expect(await say("no, cancel", "01JCUT", { lastAnswer: first.answerId })).toMatchObject({
      speech: "Okay, I won't.",
      actions: [],
    });
    expect(await chat()).toContain("NOT DONE. They cut in");

    // A light is done at once, so he says so.
    await say("turn on the lounge lamp", "01JLAMP", { lastAnswer: "" });
    expect((await say("cancel", "01JLAMP", { lastAnswer: "ans_before" })).speech).toBe(
      "Okay, I've stopped. This was already done: turn on the lounge lamp.",
    );
  });

  it("takes only an answer to a message he read out by himself", async () => {
    const { say } = await setup("phone");
    let tools: string[] = [];
    setModelOverride(
      scriptedModel((_prompt, options) => {
        tools = (options.tools ?? []).map((tool) => tool.name);
        return { text: "I'm on it." };
      }),
      [FAKE_MODEL_INFO],
    );
    const readOut = "Sam on WhatsApp: Where are you? Would you like to answer?";
    expect(await say("yes", "01JYES", { readOut })).toMatchObject({
      speech: "What should I say?",
      continueConversation: true,
    });
    expect(tools).toEqual([]);
    for (const no of ["Nah", "No, leave it", "No, I'm driving", "Not right now"]) {
      expect((await say(no, "01JNAH", { readOut })).speech).toBe("Okay, I'll leave it.");
    }
    expect(tools).toEqual([]);
    await say("take the next exit on the left", "01JCAR", { readOut });
    expect(tools).toEqual(["phone_text"]);
  });

  it("tells a reminder as it's stored, whatever he makes of it", async () => {
    // Tuesday, 9 AM in Chicago.
    vi.useFakeTimers({ now: new Date("2026-12-22T15:00:00Z"), toFake: ["Date"] });
    const { say } = await setup("phone");
    let at = "2026-12-24T16:00";
    let words = "I have set a reminder for Thursday at 4 PM. It may snow then.";
    setModelOverride(
      scriptedModel((prompt) => {
        const isDone = JSON.stringify(prompt.at(-1)).includes('"when"');
        const input = { text: "Call Tom's parents", at };
        return isDone ? { text: words } : { toolCalls: [{ toolName: "reminders_add", input }] };
      }),
      [FAKE_MODEL_INFO],
    );
    const ask = "remind me on Thursday at 4 PM to call Tom's parents";
    const zone = { timezone: "America/Chicago" };
    const right = await say(ask, "01JREM", zone);
    expect(right.speech).toMatch(
      /^I'll remind you Thursday, December 24 at 4:00 PM: Call Tom's parents\. No phone .* It may snow then\.$/,
    );
    // He stood by the wrong day, and says the right one.
    at = "2026-12-23T16:00";
    words = "I've set it for Thursday at 4 PM.";
    const wrong = await say(ask, "01JREM2", zone);
    expect(wrong.speech).toMatch(/^I'll remind you tomorrow at 4:00 PM: .* Is that right\?$/);
    expect(wrong.continueConversation).toBe(true);
  });

  it("says what the phone does when the model has no words for it", async () => {
    const { say } = await setup("phone");
    let words = "";
    setModelOverride(
      scriptedModel((prompt) =>
        prompt.at(-1)?.role === "tool"
          ? { text: words }
          : { toolCalls: [{ toolName: "phone_timer", input: { minutes: 10 } }] },
      ),
      [FAKE_MODEL_INFO],
    );
    expect((await say("ten minute timer", "01JMUTE")).speech).toBe(
      "Starting a timer for 10 minutes.",
    );
    // What's only polite doesn't hold up the timer.
    words = "Ten minutes, starting now. Is there anything else I can help you with?";
    expect((await say("ten minute timer", "01JPOLITE")).continueConversation).toBe(false);
  });

  it("answers with what the phone does, without asking the model again", async () => {
    // Before seven in the morning, "7 tomorrow" is asked about.
    vi.useFakeTimers({ now: new Date("2026-12-22T15:00:00Z"), toFake: ["Date"] });
    const { h, say } = await setup("phone");
    const call = (name: string, input: object) => ({ toolName: `phone_${name}`, input });
    const ten = call("timer", { minutes: 10 });
    const jazz = call("music", { play: "jazz" });
    const sam = "5550100199";
    let next: { toolName: string; input: object }[] = [];
    let asked = 0;
    setModelOverride(
      scriptedModel((prompt) => {
        asked++;
        return prompt.at(-1)?.role === "tool"
          ? { text: "That isn't all of it." }
          : { toolCalls: next };
      }),
      [FAKE_MODEL_INFO],
    );
    const timer = "Starting a timer for 10 minutes.";
    const atOnce: [string, typeof next, string][] = [
      ["Set a ten minute timer, please", [ten], timer],
      ["okay Alfred, can you start a timer for 10 minutes?", [ten], timer],
      ["play some jazz and set a timer for ten minutes", [jazz, ten], `Playing jazz. ${timer}`],
      [
        "wake me up at 7 a.m. tomorrow",
        [call("alarm", { time: "07:00" })],
        "Setting an alarm for 7:00 AM.",
      ],
      ["play What Is Love", [call("music", { play: "What Is Love" })], "Playing What Is Love."],
      [
        "cancel my timer",
        [call("timer", { change: true })],
        "I can't change or cancel your timers myself, so I'm opening them for you.",
      ],
    ];
    for (const [i, [text, calls, speech]] of atOnce.entries()) {
      next = calls;
      asked = 0;
      const said = await say(text, `01JONCE${i}`);
      expect(said, text).toMatchObject({ speech, continueConversation: false, needsOk: false });
      expect(said.actions, text).toHaveLength(calls.length);
      expect(asked, text).toBe(1);
      const chat = await listMessages(h.services.db, `voice-01JONCE${i}`);
      expect(JSON.stringify(chat.at(-1)!.content), text).toContain(JSON.stringify(speech));
    }

    // Whatever isn't surely all of it is for the model.
    const goesOn: [string, typeof next][] = [
      ["set a timer for ten minutes and will it rain", [ten]],
      ["set a timer for ten minutes what's the capital of France", [ten]],
      ["set a timer for ten minutes turn off the lights", [ten]],
      ["set a timer for ten minutes and another for ten minutes", [ten]],
      ["set timers for 10 and 15 minutes", [ten]],
      ["set a timer for 20 minutes", [ten]],
      ["don't set a timer for ten minutes", [ten]],
      ["how long is the timer", [ten]],
      ["call 5550100199 and send him a message", [call("call", { who: sam })]],
      ["play jazz and call Zelda", [jazz, call("call", { who: "Zelda" })]],
      ["play jazz and turn on the hallway light", [jazz, { toolName: "home_states", input: {} }]],
    ];
    for (const [i, [text, calls]] of goesOn.entries()) {
      next = calls;
      asked = 0;
      expect((await say(text, `01JMORE${i}`)).speech, text).toBe("That isn't all of it.");
      expect(asked, text).toBe(2);
    }
  });

  it("says that a text goes out as soon as they've said yes, unless they asked for more", async () => {
    const { say } = await setup("phone");
    const to = "5550100199";
    let asked = 0;
    setModelOverride(
      scriptedModel((prompt) => {
        asked++;
        if (prompt.at(-1)?.role === "tool") return { text: "And it won't rain." };
        if (JSON.stringify(prompt.at(-1)).includes("a text to"))
          return { text: "What should I say?" };
        return { toolCalls: [{ toolName: "phone_text", input: { to, text: "I'm late" } }] };
      }),
      [FAKE_MODEL_INFO],
    );
    await say(`tell ${to} that I'm late`, "01JSOON");
    expect(await say("yes", "01JSOON")).toMatchObject({
      speech: `Sending your text to ${to}.`,
      actions: [{ do: "text", number: to }],
      needsOk: false,
      continueConversation: false,
    });
    expect(asked).toBe(1);

    await say(`tell ${to} that I'm late and will it rain`, "01JRAIN");
    expect((await say("yes", "01JRAIN")).speech).toBe("And it won't rain.");

    // What they asked for before he had to ask something still counts.
    for (const [text, speech] of [
      [`send a text to ${to}`, `Sending your text to ${to}.`],
      [`send a text to ${to} and will it rain`, "And it won't rain."],
    ] as const) {
      expect((await say(text, `01J${text.length}`)).continueConversation).toBe(true);
      await say("I'm late", `01J${text.length}`);
      expect((await say("yes", `01J${text.length}`)).speech, text).toBe(speech);
    }
  });

  it("says itself what he can't do, when the model says that he did", async () => {
    const { say } = await setup("phone");
    setModelOverride(
      scriptedModel((prompt) =>
        prompt.at(-1)?.role === "tool"
          ? { text: "I have stopped the navigation." }
          : { toolCalls: [{ toolName: "phone_navigate", input: { stop: true } }] },
      ),
      [FAKE_MODEL_INFO],
    );
    expect(await say("stop navigation")).toMatchObject({
      speech: "I can't stop the directions myself, so I'm opening Maps for you.",
      actions: [{ do: "open", app: "Maps" }],
    });
  });

  it("never says it's calling when it isn't", async () => {
    const { say } = await setup("phone");
    let says = "Calling 5550100199 now.";
    let doesAfterAll = false;
    setModelOverride(
      scriptedModel((prompt) => {
        const wasTold = JSON.stringify(prompt).includes("You called no tool");
        const isDone = prompt.at(-1)?.role === "tool";
        if (doesAfterAll && wasTold && !isDone) {
          return { toolCalls: [{ toolName: "phone_call", input: { who: "5550100199" } }] };
        }
        return { text: says };
      }),
      [FAKE_MODEL_INFO],
    );
    expect(await say("call 5550100199", "01JLIES")).toMatchObject({
      speech: "I'm sorry, that didn't work, and nothing was done. Ask me again.",
      actions: [],
    });
    doesAfterAll = true;
    expect((await say("call 5550100199", "01JTOLD")).actions).toEqual([
      { do: "call", number: "5550100199" },
    ]);
    doesAfterAll = false;
    const lies = ["I have sent a text to Sam.", "I will inform Sam that you're late.", "Done."];
    const more = ["I have already sent it.", "I sent it to Sam.", "It's sent.", "Message sent."];
    more.push("The text message was sent to Priya.", "Your message has been delivered.");
    for (says of [...lies, ...more, "Noted. phone_text{to:Sam,text:Late}"]) {
      expect((await say("tell Sam I'm late", "01JSENT")).speech).toMatch(/nothing was done/);
    }
    const offers = ["Tell me what time, and I'll set the alarm.", "I'll set a timer if you like."];
    const facts = ["The opening hours are nine to five.", "Mom is calling you at six."];
    for (says of [...offers, ...facts, "Starting at seven.", "It is set in Paris."]) {
      expect((await say("what about today", "01JTRUE")).speech).toBe(says);
    }
    // He can't know what isn't in this conversation.
    says = "Yes, I've set it for 6:30.";
    expect((await say("did you set my alarm?", "01JASKS")).speech).toMatch(/nothing like that/);
  });

  it("asks before a lock, and says that it needs an OK", async () => {
    const { say } = await setup("phone");
    expect(await say("unlock the front door")).toMatchObject({ needsOk: true, actions: [] });
    expect(await say("yes")).toMatchObject({ needsOk: false });
    expect(home.entity("lock.front_door")?.state).toBe("unlocked");
  });

  it("has a key of its own, and gives the speaker at home no directions to start", async () => {
    const { h, key, say } = await setup();
    let tools: string[] = [];
    setModelOverride(
      scriptedModel((_prompt, options) => {
        tools = (options.tools ?? []).map((tool) => tool.name);
        return { text: "Good evening." };
      }),
      [FAKE_MODEL_INFO],
    );
    await say("good evening");
    expect(tools).not.toContain("phone_navigate");
    await h.request("/api/phone-key", { method: "POST" });
    await h.request("/api/phone-key", { method: "DELETE" });
    const headers = { authorization: `Bearer ${key}` };
    expect((await h.anonymous("/api/voice/check", { headers })).status).toBe(204);
  });
});

describe("an answer that was written to be read", () => {
  const PORTFOLIO = [
    "Your portfolio is worth **$312,458.27**, down $4,127.93 (-1.30%) today:",
    "",
    "| Account | Value | Today |",
    "|---|---|---|",
    "| RB Main | $142,310.55 | -1.99% |",
    "| Roth IRA | $68,204.18 | -1.32% |",
    "- Nvidia fell 4.12%.",
    "- Exxon rose 0.75%.",
    "",
    "Chip makers fell after new export rules, and they're a third of what you hold. The rest of it hardly moved, and your dividends came in as they should.",
    "The market opens again tomorrow at the usual time, and nothing you own reports before Friday.",
    "",
    "Would you like it by sector?",
  ].join("\n");
  /** What it says in sentences. The accounts and the shares are for the eye. */
  const SHORT =
    "Your portfolio is worth about $312,000, down $4,128 today. Chip makers fell after new export rules, and they're a third of what you hold.";
  let written = PORTFOLIO;

  beforeEach(() => {
    written = PORTFOLIO;
    setModelOverride(
      scriptedModel(() => ({ text: written })),
      [FAKE_MODEL_INFO],
    );
  });

  it("is told in its own few sentences, on the phone and at home, and stays whole in the chat", async () => {
    for (const who of ["phone", "voice"] as const) {
      const { h, say } = await setup(who);
      const { speech, continueConversation } = await say("how did my portfolio change today");
      expect(speech).toMatch(SHORT);
      expect(speech).toMatch(/ Would you like it by sector\?$/);
      expect(speech).not.toMatch(/Roth|Nvidia|Exxon/);
      expect(continueConversation).toBe(true);
      const chat = JSON.stringify(await listMessages(h.services.db, "voice-01JVOICE"));
      expect(chat).toContain("$142,310.55");
    }
  });

  it("says what needs them wherever it stands, and from a bare list the first two", async () => {
    const { say } = await setup("phone");
    const bills = ["- Rent: $2,150.00, due January 1", "- Chase: $812.45, due January 5"];
    const more = ["- Xfinity: $89.00, due January 8", "- Water: $45.00, overdue by 2 days"];
    written = ["You have 5 bills, $3,214.87 in total:", ...bills, ...more, "- Gas: $118.42"].join(
      "\n",
    );
    expect((await say("which bills are coming up")).speech).toBe(
      "You have 5 bills, $3,215 in total. Water: $45.00, overdue by 2 days. Want the details?",
    );
    const own = "- Water: $45.00, due today, pay it yourself";
    written = ["You have 5 bills. Most of them pay themselves.", ...bills, ...more, own].join("\n");
    expect((await say("which bills are coming up")).speech).toMatch(/due today, pay it yourself\./);
    written = [...bills, more[0], "- Water: $45.00", "- Gas: $118.42"].join("\n");
    expect((await say("which bills are coming up")).speech).toBe(
      "Rent: $2,150, due January 1. Chase: $812, due January 5. Want the details?",
    );
  });

  it("is told whole when they ask for that, or say yes to hearing more", async () => {
    const { say } = await setup("phone");
    for (const text of ["give me the details", "tell me everything", "yes please"]) {
      await say("how did my portfolio change today");
      const { speech } = await say(text);
      expect(speech, text).toContain(
        "RB Main: value about $142,000, today minus 2%. Roth IRA: value about $68,200",
      );
      expect(speech, text).toMatch(/by sector\?$/);
    }
    const exact = await say("what is it exactly");
    expect(exact.speech).toContain(
      "down $4,127.93 (minus 1.30%) today. RB Main: value $142,310.55",
    );
  });

  it("is only shortened when it's a report, and never a dose, a recipe or a code", async () => {
    const { say } = await setup();
    const cases = [
      // Every word of these counts, and "9:50 a.m." doesn't end a sentence.
      [
        "is my flight on time",
        "No, it leaves at 9:50 a.m. from gate C18, not B12. You'll likely miss your Lisbon flight, as you have only 23 minutes.",
        "No, it leaves at 9:50 AM from gate C18, not B12. You'll likely miss your Lisbon flight, as you have only 23 minutes.",
      ],
      [
        "can I take more Tylenol",
        "You had $5 worth: 1,000 mg at 5:45 PM, so 500 mg more, but not before 11:45 PM. That's 50% of $1, 20% of $2, and 5% of $3.",
      ],
      [
        "how do I make pancakes",
        "Mix 5% of this, 10% of that, 20% more, 30% flour, 35% milk. Fry.",
      ],
      ["what's the door code", "It's 4821# or *67, and the password is Blue_Fox."],
      [
        "what's the weather like",
        "It's -5°F, so wear **two** layers.",
        "It's minus 5°F, so wear two layers.",
      ],
      [
        "and tomorrow",
        "Highs of 38°-42° and a 30%-40% chance of rain.",
        "Highs of 38° to 42° and a 30% to 40% chance of rain.",
      ],
      ["turn on the porch light", "The light isn't one of yours, so it can't be done."],
    ] as const;
    for (const [text, answer, said = answer] of cases) {
      written = answer;
      expect((await say(text)).speech, text).toBe(said);
    }
  });

  it("says what's missing, offers the rest, and knows what they heard", async () => {
    const { say } = await setup("phone");
    written = `${PORTFOLIO.replace("Would you like it by sector?", "")}\nI couldn't get a price for one small holding. I'm not a financial advisor.`;
    const { speech } = await say("how did my portfolio change today");
    expect(speech).toMatch(/I couldn't get a price for one small holding\. Want the details\?$/);
    expect(speech).not.toContain("advisor");
    let seen = "";
    setModelOverride(
      scriptedModel((prompt) => {
        seen = JSON.stringify(prompt.at(-1));
        return { text: written };
      }),
      [FAKE_MODEL_INFO],
    );
    // A yes with more in it still gets everything.
    expect((await say("yes, by account")).speech).toContain("RB Main: value about $142,000");
    expect(seen).toContain("they only heard this");
  });

  it("isn't what's read back before a yes, nor someone's message", async () => {
    const { say } = await setup("phone");
    const text = `The rent is $12,345.67, the deposit $2,500.50 and the fee 1.255%. ${"Call me. ".repeat(40)}`;
    const calls = { toolCalls: [{ toolName: "phone_text", input: { to: "5550100199", text } }] };
    setModelOverride(
      scriptedModel(() => calls),
      [FAKE_MODEL_INFO],
    );
    const { speech, needsOk } = await say("text 5550100199 about the rent");
    expect(needsOk).toBe(true);
    expect(speech).toBe(`Your text message to 5550100199: ${text.trim()} Should I send it?`);

    setModelOverride(scriptedModel(defaultFakeScript), [FAKE_MODEL_INFO]);
    const sam = { key: "s", app: "WhatsApp", from: "Sam", texts: [text], isMessage: true };
    const notifications = [{ ...sam, canReply: true }];
    const read = await say("read my messages word for word", "01JLONG", { notifications });
    expect(read.speech).toBe(`Sam on WhatsApp: ${text.trim()}`);
  });

  it("has its numbers rounded, and nothing else", () => {
    const cases = [
      ["$12,345.67", "about $12,300"],
      ["It's $1234567 now.", "It's about $1,230,000 now."],
      [
        "nearly $48,760, but under $48,475 for the lower rate",
        "nearly $48,800, but under $48,475 for the lower rate",
      ],
      ["up $450.20 (1.25%)", "up $450 (1.25%)"],
      ["12,345 dollars and 5 cents", "about $12,300"],
      ["$1,240.50, then $99.95", "$1,241, then $99.95"],
      ["up 1.46 percent, 7% or 0.03%", "up 1.5 percent, 7% or 0.03%"],
      ["The rate is 3.75%, and was 3.625%.", "The rate is 3.75%, and was 3.6%."],
    ];
    for (const [text, said] of cases) expect(rounded(text!), text).toBe(said);
    const same = [
      "$46.75 billion",
      "$1.2M",
      "Flight 1234 at 6:45",
      "312-555-0100",
      "5-10%",
      "$100",
    ];
    for (const text of same) expect(rounded(text), text).toBe(text);
  });
});

describe("talking hands-free in the app", () => {
  it("asks who an email goes to and what would happen, in the words of the voice assistant", async () => {
    const { h } = await setup();
    const ask = async (toolName: string, args: object) =>
      (
        (await (
          await h.request("/api/talk/question", json({ parts: [{ toolName, args }] }))
        ).json()) as { speech: string }
      ).speech;
    const mail = { to: "Sam <sam@example.com>", subject: "Lunch", body: "**One** o'clock?" };
    expect(await ask("gmail_send", mail)).toBe(
      "This email goes to Sam sam@example.com. The subject: Lunch. It says: One o'clock? Should I send it?",
    );
    const event = { summary: "Climbing", start: "2027-01-09T18:00", location: "The wall" };
    expect(await ask("calendar_create_event", { ...event, attendees: ["sam@example.com"] })).toBe(
      "Climbing, Saturday, January 9 at 6:00 PM at The wall. It invites sam@example.com. Should I add it to your calendar?",
    );
    const unlock = { domain: "lock", service: "unlock", entity_id: "lock.front_door" };
    expect(await ask("home_call_service", unlock)).toBe("Should I unlock the front door?");
    expect((await h.anonymous("/api/talk/question", json({ parts: [] }))).status).toBe(401);
  });
});

describe("spoken words", () => {
  it("hears a plain yes as yes, and everything else as no", () => {
    const asked = "unlock the front door";
    const YES = ["yes", "Yeah", "ok go ahead", "Sure.", "do it", "Send it", "um yes", "correct"];
    const mine = ["sounds good", "yes please Alfred", "Yes, open it", "Yes, unlock the front door"];
    for (const yes of [...YES, ...mine, "Yes, I want you to", "okay thanks"]) {
      if (yes !== "Send it") expect(saidYes(yes, asked), yes).toBe(true);
    }
    const NO = [
      "no",
      "don't",
      "wait",
      "Cancel",
      "never mind",
      "no, don't unlock it",
      "okay hold on",
    ];
    const later = [
      "Okay, one second",
      "Yeah, just a minute",
      "That's okay",
      "OK that's all, thanks",
    ];
    for (const no of [
      ...NO,
      ...later,
      "okay forget it",
      "No thanks",
      "Okay, stop",
      "Not right now",
    ]) {
      expect(saidYes(no, asked), no).toBe(false);
      expect(saidNo(no, asked), no).toBe(true);
    }
    const ELSE = ["yes, but not now", "Yeah, but make it 7", "sure, but say seven instead"];
    const asks = ["did you do it", "I can do it", "Okay so", "what was that", "Yes, the back door"];
    for (const other of [...ELSE, ...asks, "no, make it 7", "Okay, navigate home"]) {
      expect(saidYes(other, asked), other).toBe(false);
      if (other !== ELSE[0]) expect(saidNo(other, asked), other).toBe(false);
    }
    // Said to someone else in the car, or a change to the text.
    const passing = ["Okay, go right", "Okay, let's go", "Let it go", "go go go", "good to know"];
    for (const other of [...passing, "Correct that", "tell her yes", "Okay right, tell him"]) {
      expect(saidYes(other, "send it Your text message to Sam"), other).toBe(false);
      expect(saidYes(other, asked), other).toBe(false);
    }
    for (const yes of ["Yes, let him know", "Okay, send it", "Go for it", "Yes, text Sam"]) {
      expect(saidYes(yes, "send it Your text message to Sam"), yes).toBe(true);
    }
    expect(saidYes("Yes, cancel it", "delete it Climbing")).toBe(true);
    expect(saidYes("Okay, stop", "stop ubuntu")).toBe(false);
    expect(saidYes("Yes, send it to Sam Carter", "send it Your text message to Sam Carter")).toBe(
      true,
    );
    expect(saidYes("Yes, make it 8", "add it to your calendar Dinner")).toBe(false);
  });

  it("asks about garage doors and alarms in plain words", () => {
    const home = (service: string, entity_id: string) =>
      describeAction({
        type: "tool-home_call_service",
        input: { domain: "x", service, entity_id },
      });
    expect(home("open_cover", "cover.garage_door")).toBe("open the garage door");
    expect(home("alarm_disarm", "alarm_control_panel.home_alarm")).toBe("disarm the home alarm");
    expect(home("alarm_arm_away", "alarm_control_panel.home_alarm")).toBe(
      "set the home alarm to away",
    );
  });

  it("names what's waiting for an OK", () => {
    expect(
      describeAction({
        type: "tool-home_call_service",
        input: { domain: "lock", service: "unlock", entity_id: "lock.front_door" },
      }),
    ).toBe("unlock the front door");
    const twice = { domain: "lock", service: "lock.unlock", entity_id: "lock.front_door" };
    expect(describeAction({ type: "tool-home_call_service", input: twice })).toBe(
      "unlock the front door",
    );
    // Wherever the model puts it, the yes is for what's named.
    const unlock = { domain: "lock", service: "unlock" };
    const inData = { ...unlock, data: { entity_id: ["lock.front_door", "lock.shed"] } };
    expect(describeAction({ type: "tool-home_call_service", input: inData })).toBe(
      "unlock the front door and the shed",
    );
    const inArea = { ...unlock, data: { area_id: "garage" } };
    expect(describeAction({ type: "tool-home_call_service", input: inArea })).toBe(
      "unlock everything in the garage",
    );
    const step = (action: string, entity_id: string) => ({ action, target: { entity_id } });
    const actions = [step("lock.unlock", "lock.front_door"), step("light.turn_on", "light.hall")];
    expect(
      describeAction({
        type: "tool-home_save_automation",
        input: { alias: "Evening routine", actions },
      }),
    ).toBe("save the automation Evening routine, which would unlock the front door");
    expect(describeAction({ type: "tool-gmail_send" })).toBe("send it");
    expect(describeAction({ type: "tool-trips_remove", input: { trip: "Lisbon" } })).toBe(
      "remove your trip to Lisbon",
    );
  });

  it("has the home ready from the first step, with how to use it", async () => {
    const { say } = await setup();
    let first: { tools: string[]; loadable: string; system: string } | undefined;
    setModelOverride(
      scriptedModel((prompt, options) => {
        first ??= {
          tools: (options.tools ?? []).map((tool) => tool.name),
          loadable: JSON.stringify(options.tools),
          system: systemText(prompt),
        };
        return { text: "Good evening." };
      }),
      [FAKE_MODEL_INFO],
    );
    await say("good evening");
    expect(first!.tools).toContain("home_states");
    expect(first!.system).toContain("Look with home_states before acting");
    expect(first!.loadable).not.toContain("- home: ");
  });

  it("tells the model its answer is spoken", () => {
    const text = buildInstructions(
      {
        threadId: "t",
        modelId: FAKE_MODEL_INFO.id,
        think: false,
        toolsets: [],
        timezone: "UTC",
        now: new Date(),
        voice: true,
      },
      { facts: [], toolsets: [] },
    );
    expect(text).toMatch(/read aloud/);
    expect(text).toMatch(/They answer yes or no out loud/);
    expect(text).toMatch(/At most two numbers/);
  });
});
