import { saidYes } from "@alfred/shared";
import { generateText } from "ai";
import { PLEASANTRY } from "../chat/route";
import { EMOJI } from "../lib/for-the-ear";
import {
  createChatModel,
  findModel,
  ollamaProviderOptions,
  resolveDefaultModelId,
} from "../models/registry";
import { pushText } from "../schedules/run";

/** Then they get all of the answer, however long. */
const WANTS_ALL =
  /\b(details?|detailed|(?<!\b(?:is|was) |['’]s )everything|in full|full|lists?|the rest|one by one|each|every|break (it|that|them) down|tell me more|go on|what else)\b/i;
/** And with these, the numbers as they are too. */
const WANTS_EXACT =
  /\b(exact(ly)?|precise(ly)?|to the (cent|penny)|word for word|read|what does it say)\b/i;

/** Of more than this, what was heard first is gone by the end. */
const MOST_WORDS = 60;
const MOST_NUMBERS = 3;
/** When it has to be cut, it still has all its numbers, so shorter. In letters. */
const CUT_LENGTH = 240;

const NUMBERS = /\$?\d[\d.,:/-]*( (dollars|percent))?|\b(dollars|percent)\b/gi;
/** "Want it by account?", which can go. "Which one should I book?" needs what came before it. */
const OFFER =
  /^\W*((would|do) you (like|want)|want|shall I|should I (tell|give|list|read)|let me)\b/i;

const wordsIn = (text: string) => text.split(/\s+/).length;
const sentencesOf = (text: string) =>
  text.split(/(?<!\b(?:Dr|Mrs?|Ms|St)\.)(?<=[.!?…])\s+/).filter(Boolean);

/** The sign of "-1.3%", which isn't heard. */
const MINUS = /(?<![\w)])[-−](?=\$\d|\d[\d.,]*\s?%)/g;

/** Numbers the way people say them. */
export function rounded(text: string): string {
  return (
    text
      .replace(
        /\$?(\d[\d,]*(?:\.\d+)?) dollars\b(?: and (\d\d?) cents)?/gi,
        (_, dollars: string, cents?: string) =>
          `$${dollars}${cents ? `.${cents.padStart(2, "0")}` : ""}`,
      )
      .replace(MINUS, "minus ")
      .replace(
        /(\b(?:about|around|nearly|almost|roughly|approximately|over|under|than|just) )?\$(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?![\d,.]*\d|\s?(?:thousand|million|billion|trillion|[kmbt]\b))/gi,
        (all, before: string | undefined, dollars: string, cents = "") => {
          const exact = Number(dollars.replaceAll(",", "") + cents);
          if (exact < 100) return all;
          const round = exact < 10_000 ? Math.round(exact) : Number(exact.toPrecision(3));
          const about = before ?? (exact >= 10_000 && round !== exact ? "about " : "");
          return `${about}$${round.toLocaleString("en-US")}`;
        },
      )
      // An expense ratio of 0.03% isn't nothing.
      .replace(/\d+\.\d{2,}(?=\s?(%|percent\b))/gi, (percent) =>
        Number(percent) < 0.1 ? percent : `${Number(Number(percent).toFixed(1))}`,
      )
  );
}

/** As many whole sentences as fit. */
function cut(sentences: string[], length: number): string {
  let said = sentences[0] ?? "";
  for (const sentence of sentences.slice(1)) {
    if (said.length + sentence.length >= length) break;
    said += ` ${sentence}`;
  }
  return said;
}

const SYSTEM = `Someone asked something on the phone. You get what they asked and the answer as it was written down, and you say it to them out loud.
They can't see anything, and forget what they hear at once. So tell only what they most need to know, the way a friend would, in two or three short sentences of at most 45 words together:
1. The answer to what they asked, and what it means: up or down since when, or how many there are. Say why only when the answer does.
2. The one or two things that stand out. What's late, wrong, dangerous or needs them to do something comes before what's only big.
Use at most two numbers in all, copied from the answer. A change is an amount or a percentage, not both. Keep times, days, places and names, and what happens then, exactly as they are.
Never go through the answer one thing after another. Leave the rest out, and say nothing that isn't in the answer.
Speak in plain sentences: no lists, no Markdown, and no question at the end.`;

/** A written answer in two or three spoken sentences, or null when no model could. */
async function inShort(asked: string, written: string): Promise<string | null> {
  const model = await resolveDefaultModelId();
  if (!model) return null;
  try {
    const { text } = await generateText({
      model: createChatModel(model),
      system: SYSTEM,
      prompt: `The written answer:\n${written.slice(0, 8000)}\n\nThey asked: ${asked}\nSay it to them, and answer that first:`,
      maxOutputTokens: 200,
      // With another context size Ollama would load the model again, and once more for the next reply.
      providerOptions: ollamaProviderOptions(await findModel(model), false),
      abortSignal: AbortSignal.timeout(30_000),
    });
    return text.trim() || null;
  } catch (error) {
    console.error("[alfred] couldn't put an answer in fewer words:", error);
    return null;
  }
}

/**
 * An answer that was looked up, the way a person would tell it: rounded, and in a few sentences when
 * it was written to be read. All of it stays in the chat, for "give me the details".
 */
export async function outLoud(asked: string, written: string, length: number): Promise<string> {
  const isExact = WANTS_EXACT.test(asked);
  const answer = isExact ? written.replace(MINUS, "minus ") : rounded(written);
  // Each line of a list or a table is a sentence, or nobody hears where it ends.
  const lines = answer
    .replace(EMOJI, "")
    // The heads of a table's columns.
    .replace(/^\s*\|.*\n\s*\|[\s|:-]+$/gm, "")
    .split("\n")
    .filter((line) => /\w/.test(line))
    .map((line) =>
      line
        .replace(/\[\d+\]\([^)]*\)/g, "")
        .replace(/^[\s|]*([-*+•]\s+|\d+[.)]\s+)?/, "")
        .replace(/[*_`|\s]+$/, "")
        .replace(/\s*\|\s*/g, ", ")
        .replace(/(?<![.!?…:;,])$/, "."),
    );
  const text = pushText(
    { id: "said", role: "assistant", parts: [{ type: "text", text: lines.join(" ") }] },
    Number.POSITIVE_INFINITY,
  );
  // A yes is to "Want it by account?".
  if (isExact || WANTS_ALL.test(asked) || saidYes(asked)) return cut(sentencesOf(text), length);

  const sentences = sentencesOf(text.replace(PLEASANTRY, ""));
  const question = sentences.at(-1)?.endsWith("?") ? sentences.pop()! : "";
  const plain = sentences.join(" ");
  const isShort =
    wordsIn(plain) <= MOST_WORDS && (plain.match(NUMBERS)?.length ?? 0) <= MOST_NUMBERS;
  if (isShort || (question && !OFFER.test(question))) return cut(sentencesOf(text), length);

  const short = (await inShort(asked, answer)) ?? "";
  const said = sentencesOf(rounded(short).replace(/[*_#`]/g, ""))
    .filter((sentence) => !sentence.endsWith("?"))
    .slice(0, 3)
    .join(" ");
  if (said && wordsIn(short) < wordsIn(plain)) return `${said} ${question}`.trim();
  const start = cut(sentences, CUT_LENGTH);
  return start === plain
    ? `${plain} ${question}`.trim()
    : `${start} There's more, if you ask me for the details.`;
}
