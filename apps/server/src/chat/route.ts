import {
  type AlfredMessageMetadata,
  ANSWERED_ALREADY,
  chatRequestBodySchema,
  type ParsedChatRequest,
  type PhoneNotificationsResult,
  type PhoneResult,
  RESEARCH_PROMPT,
  TOOL,
  type ToolsetId,
} from "@alfred/shared";
import { handleChatStream } from "@mastra/ai-sdk";
import {
  createUIMessageStreamResponse,
  getToolName,
  isToolUIPart,
  readUIMessageStream,
  type ToolUIPart,
  type UIMessage,
  type UIMessageChunk,
} from "ai";
import { ALFRED_AGENT_ID } from "../agent/alfred";
import {
  type AlfredContext,
  makeRequestContext,
  readContext,
  safeTimezone,
} from "../agent/context";
import { timeNote } from "../agent/instructions";
import { toolGroups, unloadedTools } from "../agent/toolsets";
import type { ProtectedRoutes } from "../app";
import { type Db, run } from "../db/client";
import { forTheEar } from "../lib/for-the-ear";
import { readHistory } from "../mcp/brokerage-file";
import {
  contextWindow,
  findModel,
  ollamaProviderOptions,
  resolveDefaultModelId,
} from "../models/registry";
import type { Services } from "../services";
import { createThread, getThread, isBehind, listMessages, upsertMessage } from "../threads/store";
import { uploadIdFromUrl } from "../uploads/preprocess";
import { readExtract } from "../uploads/store";
import "./declines";
import { addFact } from "../memory/store";
import { prepareMessages } from "./prepare";

const MAX_STEPS = 12;
/** A small model can call a tool the wrong way again and again; two goes are enough. */
const MAX_WRONG_CALLS = 2;

// A tool's result arrives wrapped as { type: "json", value: { error: true, message } }
// when the model filled the call in wrong.
type FinishedStep = { toolResults?: readonly { output?: unknown }[] };

/** True once the reply's tool calls have failed MAX_WRONG_CALLS times for being filled in wrong. */
function tooManyWrongCalls({ steps }: { steps: readonly FinishedStep[] }): boolean {
  const wrong = steps
    .flatMap((step) => step.toolResults ?? [])
    .filter((result) => {
      const output = result.output as { value?: { error?: unknown } } | undefined;
      return output?.value?.error === true;
    });
  return wrong.length >= MAX_WRONG_CALLS;
}

/**
 * A message that starts the way /research does makes the reply's first step a deep research call,
 * with that the only tool on offer, since a small model often answers from memory instead.
 */
function researchFirst(messages: UIMessage[], toolsets: ToolsetId[]) {
  const last = messages.at(-1);
  const text =
    last?.role === "user" ? last.parts.map((p) => (p.type === "text" ? p.text : "")).join("") : "";
  if (!toolsets.includes("web") || !text.startsWith(RESEARCH_PROMPT.trim())) return undefined;
  return ({ stepNumber }: { stepNumber: number }) =>
    stepNumber === 0
      ? {
          activeTools: [TOOL.deepResearch],
          toolChoice: { type: "tool" as const, toolName: TOOL.deepResearch },
        }
      : undefined;
}

/**
 * Asked to load an attached brokerage history, the reply's first step is that import, with it the
 * only tool on offer: small models otherwise copy the trades one by one, or only say they did.
 */
async function importFirst(s: Services, messages: UIMessage[], tools: string[]) {
  const last = messages.at(-1);
  const toolName = tools.find((name) => name.endsWith("_import_file"));
  if (last?.role !== "user" || !toolName) return undefined;
  const text = last.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ");
  if (!/\b(load|import|add|put|record|enter|upload|save|sync|update)\b/i.test(text))
    return undefined;
  for (const part of last.parts) {
    const id = part.type === "file" && uploadIdFromUrl(part.url);
    const file = id && (await readExtract(s.config.dataDir, id));
    if (!file || !readHistory(file.text)) continue;
    return ({ stepNumber }: { stepNumber: number }) =>
      stepNumber === 0
        ? { activeTools: [toolName], toolChoice: { type: "tool" as const, toolName } }
        : undefined;
  }
  return undefined;
}

/** "Remember that I teach until 3:30". A small model says that it will, and saves nothing. */
export const REMEMBER =
  /^\W*((please|hey|ok|okay|and|alfred|can you|could you)\W+)*(remember|don['’]t forget|keep in mind) (that|this|i(?! (need|have|should|must|want) to\b)|i['’]m|my|we|our|he|she|they)\b(?!.*(\?|\b(what|where|when|who|which|how) (was|is|did|do|were|are)\b))/i;

/** "Remind me at 6 to…", and not "remind me what Sam said". */
const REMIND =
  /^\W*((please|hey|ok|okay|and|alfred|can you|could you|will you)\W+)*(remind me\b(?! (what|who|where|when|why|how|which|of)\b)|set (me )?(a|another) reminder\b)/i;

const NOTHING_DONE =
  "You loaded tools and used none, so nothing has been done, and nothing goes on after this reply. If the owner asked for something these tools do, call the tool now. If you can't, say plainly that it isn't done and why.";

const DONE =
  "(called|sent|set|started|stopped|cancell?ed|turned|opened|texted|messaged|paused|changed|informed|told(?! you)|added(?! up)|put|moved|deleted|removed|booked|unlocked|locked|archived|saved|noted|remembered|scheduled|replied|reminded)";
/** "I've already sent it", and "I'll set it", of which nothing comes after this answer. */
const SAYS_I_DID = new RegExp(
  `\\bI(['’]ve| have)?( already| now| just| also| successfully)* ${DONE}\\b|` +
    "\\b(I['’]ll|I will) (now )?(call|play|open|set|start|send|text|turn|pause|skip|cancel|add|remind|put|(message|inform|tell|let)(?! you))\\b",
  "i",
);
/** "Calling Priya now". */
const SAYS_IT_STARTS =
  /^\W*((okay|ok|sure|certainly|alright|all right|right away|of course|yes|now|got it|great|I['’]m|I am)[,.!]* ){0,3}(calling|playing|opening|setting|starting|sending|texting|turning|pausing|skipping|navigating)(?! (hours|times|at|from|on|in|with|by|is|are|was)\b)\b/i;
/** "Message sent", "Your timer is set". */
const SAYS_IT_IS_DONE = new RegExp(
  "\\b(it|that|(your|the)( \\w+)? (text|message|email|reply|timer|alarm|reminder|event|appointment|call))(['’]s| is| was| has been| have been)( already| now| just)* (sent|delivered|cancell?ed|deleted|unlocked)\\b|" +
    "\\b(timer|alarm|reminder) (is|has been|was)( already| now)? (set|on|running)\\b|" +
    "^\\W*(yes\\W+)?((message|text|email|reply) sent\\b|(sent|it went( out| through)?)\\s*[.!,])|^\\W*(all )?done[.!]",
  "i",
);
/** To something he was asked to do, "Sure!" and "The door is now locked" say that it's done too. */
const SAYS_YES =
  /^\W*(sure|okay|ok|certainly|alright|all right|of course|got it|consider it)\b|\bnow\b/i;
/** "I'll set a timer if you like" is an offer, and "I can't" is true. */
const CLAIMS_NOTHING =
  /\?$|\b(if you|if that|when you|once you|tell me|let me know|just say|would you|want me|(can)?not|unable|failed|sorry|no (way|tool))\b|n['’]t\b/i;

/** What's asked of him to do, rather than to tell. */
const REQUEST =
  /^\W*((okay|ok|hey|alfred|please|now|then|also|and|can you|could you|would you|will you|i want you to|i need you to|quickly)\W+)*(text|message|email|call(?! (it|me))|ring|phone|dial|send(?! me)|reply|tell(?! (me|us|a|an)\b)|let \w+ know|navigate|take me|set|start|pause|resume|skip|play|turn|switch|open|close|lock|unlock|arm|disarm|add(?! \d)|put|book (a|an|the|me|us)|schedule|cancel|delete|remove|archive|remind me (?!wh|how)|remember that)\s+\w/i;
const ASKS_ABOUT = /^\W*(who|what|which|when|where|why|how)\b/i;
const ASKS_WHETHER = /^\W*(did|have|has|is|are|was|were)\b/i;

/** "Ten minute timer", "lights off". */
const SHORT_REQUEST =
  /\b(timer|alarm)( (for|at)\b|\W*$)|\blights? (on|off)\W*$|^\W*remember (that|this)\b/i;
export const isRequest = (text: string) =>
  text.split(/[.?!,;]|\b(?:and|then)\b/i).some((clause) => REQUEST.test(clause)) ||
  (SHORT_REQUEST.test(text) && !ASKS_ABOUT.test(text) && !ASKS_WHETHER.test(text));

/** The tools that only look something up, by their names. */
const LOOKS_UP =
  /(^|_)(use_tools|skill|search|read|list|lists|get|find|states|history|logbook|status|report|check|today|notifications|screen|scores|calculate|money|time|habits|snapshot|drive|research|page|attachment)(_|$)/;
type AnyPart = {
  type: string;
  output?: { error?: unknown; says?: string };
  errorText?: string;
};

/** Whether a part of a reply is a tool that changes something. */
export const isActing = ({ type }: { type: string }) =>
  type.startsWith("tool-") && !LOOKS_UP.test(type.slice(5));

/**
 * Whether an answer for which nothing was done claims that something was. `before` is the chat so
 * far, and `hasLooked` whether he looked something up for this answer.
 */
export function claimsToAct(answer: string, before: UIMessage[], hasLooked = false): boolean {
  const claims = answer.split(/(?<=[.!?])\s+/).filter((said) => !CLAIMS_NOTHING.test(said));
  const has = (pattern: RegExp) => claims.some((sentence) => pattern.test(sentence));
  const claimsMore = has(SAYS_IT_STARTS) || has(SAYS_IT_IS_DONE);
  const asked = textOf(before.at(-1)!);
  if (isRequest(asked)) {
    if (has(SAYS_I_DID) || claimsMore || has(SAYS_YES)) return true;
    // "Turn off the heating" and nothing done: whatever he tells of it, such as "The heating is
    // off", isn't so. Unless it was that way already, or it's what he looked up.
    return !hasLooked && claims.some((sentence) => !/\balready\b/i.test(sentence));
  }
  // "When did she send it?" gets "It was sent at three", which claims nothing.
  if (!has(SAYS_I_DID) && (ASKS_ABOUT.test(asked) || !claimsMore)) return false;
  // "I've sent it" is right when that's the last thing that was done. When it was declined, or
  // never reached the phone, it's wrong whatever they asked.
  const latest = before.flatMap(({ parts }) => parts as AnyPart[]).findLast(isActing);
  if (latest) {
    const { error, says } = latest.output ?? { error: true };
    return Boolean(error) || Boolean(says?.startsWith("I can't"));
  }
  // Never having done anything, "yes, I sent it" is only right when he has just looked it up.
  return (has(SAYS_I_DID) && !hasLooked) || !ASKS_WHETHER.test(asked);
}

/** The most words of an answer that only says something was done. A longer one holds what was asked. */
const MOST_CLAIMING = 60;

/** The same in a typed chat, where "add a line on costs" can be done in the answer itself. */
const claimsInShort = (answer: string, asked: UIMessage) =>
  asked.role === "user" &&
  isRequest(textOf(asked)) &&
  answer.split(/\s+/).length <= MOST_CLAIMING &&
  answer.split(/(?<=[.!?])\s+/).some((said) => SAYS_I_DID.test(said) && !CLAIMS_NOTHING.test(said));

/** What's left of an answer without the sentences that say something was done. */
export const withoutClaims = (answer: string) =>
  answer
    .split(/(?<=[.!?])\s+/)
    .filter((said) => ![SAYS_I_DID, SAYS_IT_STARTS, SAYS_IT_IS_DONE].some((one) => one.test(said)))
    .join(" ");

/** Words that ask for nothing by themselves. */
const PLAIN_WORDS =
  "a an and the my me i m this some to for on in at of up with please can could would will you hey ok okay yes alfred now set start put turn switch make get give take go wake percent today tonight tomorrow morning afternoon evening";
/** The ways to ask for a message to be sent. */
const TEXT_WORDS = "tell send say saying let know that message answer reply ask write";
/** And for messages to be read. */
const READ_WORDS =
  "read check any new unread message text whatsapp notification do have got is are there what did who wrote written say word exactly it that them";
/** And for music. "Stop the timer" isn't answered by starting one. */
const MUSIC_WORDS = "play skip stop";
const NUMBERS = "zero one two three four five six seven eight nine ten eleven twelve".split(" ");

/** The words of a text to compare: "ten minute" and "10 minutes" are the same. */
const wordsOf = (text: string) =>
  (
    text
      .toLowerCase()
      .replace(/\b([ap])\.\s?m\b/g, "$1m")
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).map((word) => (NUMBERS.includes(word) ? `${NUMBERS.indexOf(word)}` : word.replace(/s$/, "")));

type StepPart = {
  type: string;
  text?: string;
  toolName?: string;
  input?: unknown;
  output?: unknown;
};

/**
 * What the phone tools say they're doing, when that's the whole answer, so the model isn't asked
 * once more only to put it in words. Every word of the request has to be a plain one or one that a
 * tool was given or says. In "a ten minute timer, and will it rain", rain isn't, and he goes on.
 */
function phoneAnswer(messages: UIMessage[], steps: readonly { content: unknown }[]): string {
  const parts = steps.flatMap((step) => step.content as StepPart[]);
  const calls = parts.filter((part) => part.type === "tool-call");
  const says = parts.flatMap((part) => {
    const { value } = (part.output ?? {}) as { value?: PhoneResult & PhoneNotificationsResult };
    if (value?.say) return [value.say];
    return part.toolName?.startsWith("phone_") && value?.action && value.says ? [value.says] : [];
  });
  const hasWritten = parts.some((part) => part.type === "text" && part.text?.trim());
  if (!calls.length || says.length !== calls.length || hasWritten) return "";

  // What came before an answer that settled it isn't part of this request. "Ten minutes", said to
  // "How long?", belongs to the timer, and to whatever else they asked for with it.
  let asked = "";
  for (const message of messages.toReversed()) {
    if (message.role === "user") asked += ` ${textOf(message)}`;
    else if (asked) {
      const hasFailed = (message.parts as AnyPart[]).some((p) => p.errorText || p.output?.error);
      const said = textOf(message).replace(PLEASANTRY, "").trim();
      if (said && !said.endsWith("?") && !hasFailed && !wasStopped(message)) break;
    }
  }
  // "An alarm for 8 tonight and 8 tomorrow" is two things, though the second has no new words.
  if (asked.split(/\b(?:and|then|also|plus)\b/i).length > calls.length) return "";
  const uses = (tool: string, words: string) =>
    calls.some(({ toolName }) => toolName === tool) ? words : "";
  const own = [
    uses(TOOL.phoneText, TEXT_WORDS),
    uses(TOOL.phoneMusic, MUSIC_WORDS),
    uses(TOOL.phoneNotifications, READ_WORDS),
  ];
  const given = calls.map(({ toolName, input }) => `${toolName} ${JSON.stringify(input)}`);
  const known = wordsOf([PLAIN_WORDS, ...own, ...given, ...says].join(" "));
  const words = wordsOf(asked);
  if (!words.length || !words.every((word) => known.includes(word))) return "";
  return [...new Set(says)].map(forTheEar).join(" ");
}

const NOT_CALLED =
  "You called no tool for that, so nothing has been done, whatever you said. If they asked for something, call the tool for it now. If you can't, say plainly that it isn't done.";

const NOT_SENT =
  "You called no tool, so nothing was sent. If what they said is their answer to the message that was read out to them, call phone_text with it now. If they asked about the message, answer that.";

/** What an answer says when it owns up to something not having worked. */
export const OWNS_UP = /\?|n['’]t\b|\b(can)?not\b|\bunable\b|\bfailed\b|\berror\b|\bsorry\b/i;

/** "Is there anything else?", which isn't a question about what was asked. */
export const PLEASANTRY = /[^.!?\n]*\b(anything else|(help|assist) you)\b[^.!?\n]*\?/gi;

const WAITS = "approval-requested";

/** How often a reply being written is saved, so a reload shows what there is so far. */
const SAVE_EVERY_MS = 2000;

/** The replies being written, by chat, so the Stop button can end one. */
const running = new Map<string, AbortController>();
/** When each of those has been saved. */
const saving = new Map<string, Promise<unknown>>();

/** Ends the reply being written in a chat, if there is one, and waits until it's saved. */
export async function stopReply(threadId: string): Promise<void> {
  running.get(threadId)?.abort();
  await saving.get(threadId)?.catch(() => undefined);
}

/** Whether a reply was written to its end, or waits for a yes. One that was cut off has no time. */
export function isFinished(message: UIMessage | undefined): boolean | undefined {
  const { durationMs, finishReason } = (message?.metadata ?? {}) as AlfredMessageMetadata;
  const waits = message?.parts.some((part) => "state" in part && part.state === WAITS);
  return waits || (Boolean(durationMs) && finishReason !== "error");
}

export const wasStopped = (message: UIMessage | undefined): boolean =>
  Boolean((message?.metadata as AlfredMessageMetadata | undefined)?.stopped);

/** How many replies are being written; an update waits for them. */
export const repliesRunning = () => running.size;
/** Each reply in progress so far, for a page opened part way through: its text, the tools it
 * has used, and when it started. */
const writtenSoFar = new Map<string, { text: string; tools: number }>();
const writingSince = new Map<string, number>();

/**
 * Starts Alfred's reply to a chat. The reply carries on when the browser goes away, as on a
 * reload or a closed tab, and is saved as it's written; `saved` settles with it once it ends.
 */
export async function startReply(
  s: Services,
  body: ParsedChatRequest,
  options: Pick<
    AlfredContext,
    "voice" | "onPhone" | "said" | "heard" | "notifications" | "screen" | "canSeeScreen"
  > & {
    onlyTools?: string[];
    /** What only the model has to know of this message, such as what they've just heard. */
    note?: string;
  } = {},
): Promise<
  | { stream: ReadableStream<UIMessageChunk>; saved: Promise<UIMessage | undefined> }
  | { error: string; isAnswered?: boolean }
> {
  const known = await catchUp(s.db, body.id, body.messages as UIMessage[]);
  if (!known) {
    return { error: ANSWERED_ALREADY, isAnswered: true };
  }
  body = { ...body, messages: known.messages };
  const modelId = body.modelId || (await resolveDefaultModelId());
  if (!modelId) {
    return {
      error: "No chat model is available. Check that Ollama is running and has a model installed.",
    };
  }
  const model = await findModel(modelId);
  const messages = await prepareMessages(body.messages as UIMessage[], model);
  const timezone = safeTimezone(body.timezone);
  const now = new Date();
  const requestContext = makeRequestContext({
    threadId: body.id,
    modelId,
    model,
    think: Boolean(body.think),
    toolsets: body.toolsets,
    timezone,
    now,
    said: textOf((body.messages as UIMessage[]).findLast(({ role }) => role === "user")!),
    ...options,
  });

  // Each step sees the small tools and the groups this chat has loaded, not every tool there is.
  const research = researchFirst(body.messages as UIMessage[], body.toolsets);
  const groups = await toolGroups(readContext(requestContext));
  const { said = "" } = readContext(requestContext);
  const ready = groups.filter(({ words }) => words?.test(said));
  const importing = await importFirst(
    s,
    body.messages as UIMessage[],
    groups.flatMap((group) => group.tools),
  );
  const isNew = messages.at(-1)?.role === "user";
  const remembers = isNew && body.toolsets.includes("memory") && REMEMBER.test(said);
  const reminding = isNew && REMIND.test(said) && ready.find(({ name }) => name === "reminders");
  if (importing) {
    // The import reads the file itself, so the model only needs to see what it is.
    for (const part of messages.at(-1)!.parts) {
      if (part.type !== "text" || !part.text.startsWith("<document")) continue;
      part.text = `${part.text.slice(0, 1000)}\n[The import reads the rest of the file.]\n</document>`;
    }
  }
  // At the end of the prompt, so what's before it stays the same (see buildInstructions).
  const latest = messages.findLastIndex((message) => message.role === "user");
  const withTime = messages.map((message, i) =>
    i === latest
      ? {
          ...message,
          parts: [
            {
              type: "text" as const,
              text: [
                timeNote(now, timezone),
                options.note,
                known.done.length &&
                  `[They asked for another try. The last one did these, and they stay done, so don't do them again: ${known.done.join(" ")}]\n\n`,
                ready.length &&
                  `[You have these tools now: ${ready.map(({ notes }) => notes).join(" ")}]\n\n`,
              ]
                .filter(Boolean)
                .join(""),
            },
            ...message.parts,
          ],
        }
      : message,
  );
  const earlierCalls = (body.messages as UIMessage[])
    .flatMap((message) => message.parts)
    .filter(isToolUIPart)
    .map((part) => ({ toolName: getToolName(part), input: part.input }));

  // Only the Stop button ends it, through the stop route below.
  running.get(body.id)?.abort();
  const controller = new AbortController();
  running.set(body.id, controller);
  writingSince.set(body.id, Date.now());

  const started = Date.now();
  let firstTokenAt: number | undefined;
  let contextTokens: number | undefined;
  const finished = new Map<string, unknown>();
  const called = new Set<string>();
  let lastOutput: { error?: unknown } | null | undefined;
  /** How often he was sent back. A small model can promise twice what it doesn't do. */
  let told = 0;
  let phoneSays = "";
  const reply = await handleChatStream({
    mastra: s.mastra,
    agentId: ALFRED_AGENT_ID,
    version: "v7",
    sendReasoning: true,
    sendSources: true,
    params: {
      messages: withTime,
      trigger: body.trigger,
      requestContext,
      maxSteps: MAX_STEPS,
      stopWhen: [
        tooManyWrongCalls,
        ({ steps }: { steps: readonly { content: unknown }[] }) => {
          if (options.onPhone) phoneSays = phoneAnswer(body.messages as UIMessage[], steps);
          return Boolean(phoneSays);
        },
      ],
      prepareStep: ({ stepNumber, steps, tools, messages: soFar, messageList }) => {
        // What sent him back stays last in what he reads. Once he has called something, it isn't so
        // any more, and he'd do the same again.
        if (steps.at(-1)?.content.some((part) => part.type === "tool-call")) {
          const notes = soFar.filter(({ content }) => content.metadata?.iterationFeedback);
          messageList.removeByIds(notes.map(({ id }) => id));
        }
        if (options.onlyTools) return { activeTools: options.onlyTools };
        if (remembers && stepNumber === 0) {
          const toolName = TOOL.remember;
          return { activeTools: [toolName], toolChoice: { type: "tool" as const, toolName } };
        }
        // With forty tools to choose from, a small one calls none, and says that it's set.
        if (reminding && stepNumber === 0) return { activeTools: reminding.tools };
        // From the content, as steps from before an approval come back without their toolCalls.
        const made = steps.flatMap((step) => step.content.filter((p) => p.type === "tool-call"));
        const waiting = groups.filter((group) => !ready.includes(group));
        const hidden = unloadedTools(waiting, [...earlierCalls, ...made]);
        const activeTools = Object.keys(tools ?? {}).filter((name) => !hidden.includes(name));
        return research?.({ stepNumber }) ?? importing?.({ stepNumber }) ?? { activeTools };
      },
      // "I'm uploading these now", with no tool called, isn't an answer. It's told so once.
      onIterationComplete: ({ toolCalls, text, isFinal, finishReason }) => {
        for (const { name } of toolCalls) called.add(name);
        // The page has the error and nothing after it, so nothing more is done either.
        if (finishReason === "error") return undefined;
        const answer = text.replace(PLEASANTRY, "");
        // Once he has been told, owning up to it settles it.
        const isHonest = told ? OWNS_UP.test(answer) : answer.includes("?");
        const isPromise = called.size === 1 && called.has(TOOL.useTools) && !isHonest;
        if (!isFinal || told >= 2 || phoneSays) return undefined;
        // They asked for it plainly, so it's kept as they said it when he only says that he did.
        if (remembers && !called.has(TOOL.remember)) {
          called.add(TOOL.remember);
          void addFact(
            s.db,
            `In their words: “${said.replace(/^.*?\b(remember|forget|mind)\s+((that|this)\b:?\s*)?/i, "").trim()}”`,
          ).catch((e) => console.error("[alfred] couldn't save what they asked to remember:", e));
          return undefined;
        }
        const asked = textOf(body.messages.at(-1) as UIMessage);
        const isQuestion = /\?$|^\W*(who|what|which|when|where|why|how|did|is|are)\b/i.test(asked);
        if (options.onlyTools && !called.size && !isQuestion) {
          told++;
          return { continue: true, feedback: NOT_SENT };
        }
        const before = body.messages as UIMessage[];
        const hasActed = [...called].some((name) => isActing({ type: `tool-${name}` }));
        const claims = options.onPhone
          ? claimsToAct(answer, before, called.size > 0)
          : claimsInShort(answer, before.at(-1)!);
        if (!hasActed && claims) {
          told++;
          return { continue: true, feedback: NOT_CALLED };
        }
        // "I've noted that", when the tool that would have said it can't.
        const isFalse = Boolean(lastOutput?.error) && !OWNS_UP.test(answer);
        if (!isPromise && !isFalse) return undefined;
        told++;
        if (!isFalse) return { continue: true, feedback: NOTHING_DONE };
        const why = typeof lastOutput?.error === "string" ? ` It said: ${lastOutput.error}` : "";
        return {
          continue: true,
          feedback: `Your last tool call failed, so what you just said isn't true.${why} Do it another way now, or say plainly that it isn't done.`,
        };
      },
      providerOptions: ollamaProviderOptions(model, body.think),
      abortSignal: controller.signal,
      hooks: {
        afterToolCall: ({ context, output, error }) => {
          const { toolCallId } = context as { toolCallId?: string };
          if (toolCallId && !error) finished.set(toolCallId, output);
          lastOutput = error ? { error } : (output as typeof lastOutput);
        },
      },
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
        return {
          modelId,
          createdAt: started,
          contextLength: contextWindow(model),
          think: Boolean(body.think),
          toolsets: body.toolsets,
          // After an approval, it isn't finished again until its end.
          ...(!isNew && { durationMs: 0 }),
        };
      }
      if (part.type === "finish") {
        const usage = part.totalUsage;
        return {
          modelId,
          durationMs: Math.max(1, Date.now() - started),
          firstTokenMs: firstTokenAt ? firstTokenAt - started : undefined,
          contextLength: contextWindow(model),
          contextTokens,
          finishReason: part.finishReason,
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
      void run(s.db, "INSERT INTO chat_errors (thread_id, at, error) VALUES (?, ?, ?)", [
        body.id,
        new Date().toISOString(),
        wholeError(error),
      ]).catch(() => undefined);
      return friendlyError(error, s.config.ollamaUrl);
    },
  });
  // Of several actions at once, each asks once the one before it is done, but Mastra keeps every
  // result until the last. Shown only then, one that ran would count as cancelled if the owner
  // sent a message in between, and Alfred would do it again.
  const stream = reply.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, out) {
        if (chunk.type === "tool-output-available") finished.delete(chunk.toolCallId);
        if (chunk.type === "tool-approval-request") {
          for (const [toolCallId, output] of finished) {
            out.enqueue({ type: "tool-output-available", toolCallId, output });
          }
          finished.clear();
        }
        // The model didn't write this answer, so it goes in here, for the chat to have one too.
        if (chunk.type === "finish" && phoneSays) {
          out.enqueue({ type: "start-step" });
          out.enqueue({ type: "text-start", id: "phone" });
          out.enqueue({ type: "text-delta", id: "phone", delta: phoneSays });
          out.enqueue({ type: "text-end", id: "phone" });
          out.enqueue({ type: "finish-step" });
        }
        out.enqueue(chunk);
      },
    }),
  );
  const [toBrowser, toSave] = stream.tee();
  const saved = saveReply(
    s.db,
    body.id,
    body.messages as UIMessage[],
    toSave,
    controller.signal,
  ).finally(() => {
    if (running.get(body.id) === controller) {
      running.delete(body.id);
      saving.delete(body.id);
      writingSince.delete(body.id);
    }
  });
  saving.set(body.id, saved);
  return { stream: toBrowser, saved };
}

/** Proxies cut a connection that's silent for a minute, and a long tool call takes longer to write. */
const BEAT_MS = 10_000;

/** The stream with a comment in it whenever nothing has come for a while. Readers skip those. */
export function neverSilent(
  stream: ReadableStream<Uint8Array>,
  beatMs: number,
): ReadableStream<Uint8Array> {
  const beat = new TextEncoder().encode(": still writing\n\n");
  let timer: ReturnType<typeof setInterval> | undefined;
  return stream.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      start(out) {
        timer = setInterval(() => {
          try {
            out.enqueue(beat);
          } catch {
            // The page has gone.
            clearInterval(timer);
          }
        }, beatMs);
      },
      transform(chunk, out) {
        timer?.refresh();
        out.enqueue(chunk);
      },
      flush: () => clearInterval(timer),
    }),
  );
}

export const chatRoutes: ProtectedRoutes = (app, s) => {
  app.post("/api/chat", async (c) => {
    const parsed = chatRequestBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid chat request" }, 400);
    const reply = await startReply(s, parsed.data, { voice: parsed.data.voice });
    if ("error" in reply) return c.json({ error: reply.error }, reply.isAnswered ? 409 : 503);
    const response = createUIMessageStreamResponse({ stream: reply.stream });
    return new Response(neverSilent(response.body!, BEAT_MS), response);
  });

  // The chats with a reply still being written, so a page opened mid-reply can say so.
  app.get("/api/chat/running", (c) => c.json([...running.keys()]));

  // What a reply in progress has written so far; a page that reloaded mid-reply shows it.
  app.get("/api/chat/:id/writing", (c) => {
    const id = c.req.param("id");
    const soFar = writtenSoFar.get(id);
    const since = writingSince.get(id);
    return c.json({
      writing: running.has(id),
      text: soFar?.text ?? "",
      tools: soFar?.tools ?? 0,
      seconds: since ? Math.floor((Date.now() - since) / 1000) : 0,
    });
  });

  app.post("/api/chat/:id/stop", (c) => {
    running.get(c.req.param("id"))?.abort();
    return c.body(null, 204);
  });
};

/**
 * Brings what a page sent up to date with what's stored: keeps the messages that never got here,
 * such as one sent without a connection, and puts in the results of what was answered on another
 * device. Nothing when what it answers has been answered already. `done` is what an earlier try at
 * the last message has done.
 */
async function catchUp(
  db: Db,
  threadId: string,
  sent: UIMessage[],
): Promise<{ messages: UIMessage[]; done: string[] } | undefined> {
  const records = await listMessages(db, threadId);
  const stored = new Map(
    records.map(({ id, content }) => [id, { ...(content as object), id } as UIMessage]),
  );
  const last = sent.at(-1)!;
  if (last.role === "assistant") {
    const before = stored.get(last.id);
    const waits = before?.parts.some((part) => "state" in part && part.state === WAITS);
    const isBeingDone = running.has(threadId) && before && !waits;
    if (isBeingDone || isBehind(last, before)) return undefined;
  }
  if (!(await getThread(db, threadId))) await createThread(db, { id: threadId });
  for (const [i, { id, ...content }] of sent.entries()) {
    if (stored.has(id)) continue;
    const parent_id = sent[i - 1]?.id ?? null;
    await upsertMessage(db, threadId, { id, parent_id, format: "ai-sdk/v6", content });
  }
  const done = records
    .filter(({ parent_id }) => parent_id === last.id)
    .flatMap(({ content }) => (content as UIMessage).parts)
    .filter((part) => isToolUIPart(part) && part.state === "output-available" && isActing(part))
    .filter((part) => !(part as AnyPart).output?.error)
    .map((part) => {
      const { input } = part as { input?: unknown };
      return `${getToolName(part as ToolUIPart)} ${JSON.stringify(input)}`;
    });
  const messages = sent.map((message) => {
    const newer = stored.get(message.id);
    return newer && isBehind(message, newer) ? newer : message;
  });
  return { messages, done };
}

/**
 * Saves the reply as it's written, every couple of seconds and when it ends, in the format the
 * browser saves it in. The browser saves it too when it's there to; this is for when it isn't.
 * A reply stopped part way is marked `stopped`.
 */
async function saveReply(
  db: Db,
  threadId: string,
  sent: UIMessage[],
  stream: ReadableStream<UIMessageChunk>,
  stopSignal: AbortSignal,
): Promise<UIMessage | undefined> {
  const last = sent.at(-1);
  // After an approval, the reply carries on in the message that asked for it.
  const continuing = last?.role === "assistant" ? last : undefined;
  const parentId = (continuing ? sent.at(-2) : last)?.id ?? null;
  const save = async ({ id, ...content }: UIMessage) => {
    if (!(await getThread(db, threadId))) await createThread(db, { id: threadId });
    await upsertMessage(db, threadId, { id, parent_id: parentId, format: "ai-sdk/v6", content });
  };
  let latest: UIMessage | undefined;
  let savedAt = Date.now();
  // Another device sees at once that it's been answered.
  if (continuing) await save(continuing).catch(() => undefined);
  try {
    for await (const message of readUIMessageStream({ message: continuing, stream })) {
      latest = message;
      writtenSoFar.set(threadId, {
        text: textOf(message),
        tools: message.parts.filter(
          (part) => part.type.startsWith("tool-") || part.type === "dynamic-tool",
        ).length,
      });
      if (Date.now() - savedAt < SAVE_EVERY_MS) continue;
      savedAt = Date.now();
      await save(message);
    }
  } catch (error) {
    console.error("[alfred] couldn't follow the reply to save it:", error);
  }
  writtenSoFar.delete(threadId);
  if (!latest) return undefined;
  // A reply stopped part way says so, so the chat can show it after a reload.
  const metadata = { ...(latest.metadata as AlfredMessageMetadata), stopped: true };
  if (stopSignal.aborted) latest = { ...latest, metadata };
  await save(latest).catch((error) => console.error("[alfred] reply not saved:", error));
  return latest;
}

/** An error with what caused it, as the first message often only says that something failed. */
function wholeError(error: unknown): string {
  const told: string[] = [];
  let current = error as { stack?: string; responseBody?: string; cause?: unknown } | undefined;
  while (current && told.length < 6) {
    told.push([current.stack ?? String(current), current.responseBody].filter(Boolean).join("\n"));
    current = current.cause as typeof current;
  }
  return told.join("\n\nCaused by: ").slice(0, 10_000);
}

const textOf = (message: UIMessage) =>
  message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");

function friendlyError(error: unknown, ollamaUrl: string): string {
  // Ollama's own words are in the body: "Internal Server Error" alone tells nobody anything.
  const { message = String(error), responseBody = "" } = (error ?? {}) as {
    message?: string;
    responseBody?: string;
  };
  const [, ollamaSays] = /"error"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(responseBody) ?? [];
  const all = `${message} ${responseBody}`;
  if (/ECONNREFUSED|fetch failed|ENOTFOUND|EHOSTUNREACH/i.test(all)) {
    return `Can't reach Ollama at ${ollamaUrl}. Is it running?`;
  }
  if (/terminated|ECONNRESET|socket hang up|other side closed/i.test(all)) {
    return "Ollama stopped part way through this answer. Check that it's running, then try again.";
  }
  if (/system memory|out of memory|insufficient memory/i.test(all)) {
    return `There isn't enough free memory for this model. Close what else uses it, or pick a smaller model.${ollamaSays ? ` Ollama says: ${ollamaSays}` : ""}`;
  }
  if (/does not support tools/i.test(all)) {
    return "This model can't use tools. Pick a model with the Tools badge, or turn the toolsets off.";
  }
  if (/does not support (images|vision)|image input/i.test(all)) {
    return "This model can't see images. Pick a model with the Vision badge.";
  }
  if (/model .* not found|pull/i.test(all)) {
    return "That model isn't installed in Ollama any more. Pick another one.";
  }
  return ollamaSays ? `Ollama couldn't answer: ${ollamaSays}` : message;
}
