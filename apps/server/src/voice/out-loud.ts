import { PLEASANTRY } from "../chat/route";
import { EMOJI } from "../lib/for-the-ear";
import { pushText } from "../schedules/run";

/** Then they get all of the answer, however long. */
const WANTS_ALL =
  /\b(details?|detailed|everything|in full|full|all of (it|them)|whole|lists?|the (rest|others)|one by one|each|every|break (it|that|them) down|more|go on|keep going|what else|again)\b/i;
/** And with these, the numbers as they are too. */
const WANTS_EXACT =
  /\b(exact(ly)?|precise(ly)?|to the (cent|penny)|word for word|read|what does it say)\b/i;
/** An answer to "Want the details?", such as "yes, by account". */
const SAYS_YES = /^\W*(yes|yeah|yep|yup|sure|please|ok|okay|go ahead)\b/i;
/** Half a recipe, a story or a way to do something is worth nothing. */
const ASKS_FOR_A_WHOLE =
  /\b(recipe|ingredients|steps|instructions|directions|story|poem|joke|toast|speech|write|draft|how (do|to|can|should|does))\b/i;
/** And half a dose, an allergy or a warning is dangerous. */
const MUST_STAY_WHOLE =
  /\b(\d+ ?(mg|mcg|ml|g|units)|dos(e|es|age)|tablets?|pills?|allerg\w+|poison\w*|911|emergency|gas leak|smell gas|carbon monoxide)\b/i;

/** Of more figures than this, or more words, what was heard first is gone by the end. */
const MOST_FIGURES = 4;
const MOST_WORDS = 90;
const FIGURES = /\$\s?\d|\d\s?%|\d (dollars|percent)\b/gi;
/** What needs them is said, wherever it stands: also in a list, and that something is missing. */
const NEEDS_THEM =
  /\b(overdue|late|failed|declined|cancell?ed|overlap\w*|clash\w*|expired?|over (your )?budget|warning|urgent|miss|due (today|tomorrow|now)|leak\w*|smoke|went off|unlocked|left open|pay (it |this )?yourself|leave (home |the house )?(by|now)|(I|we) ((ca|could|did|was|were)n['’]t|cannot|could not|was unable))\b/i;
/** "Here's how it changed today:" */
const SAYS_NOTHING = /^here(['’]s| is| are)\b/i;
/** Of a report, this is as much as is told. */
const TOLD_WORDS = 50;
const OFFERS_MORE = "Want the details?";

const wordsIn = (text: string) => text.split(/\s+/).length;
const sentencesOf = (text: string) =>
  text
    .split(/(?<!\b(?:Dr|Mrs?|Ms|St|No|vs)\.)(?<=[.!?…])\s+(?=["“(]?[\p{Lu}\d$])/u)
    .filter(Boolean);

/** "38°-42°" and "5-10%" go from one to the other. */
const RANGE = /(\d\s?[%°]?[CF]?)\s?[-–]\s?(?=\$?\d[\d.,]*\s?[%°])/g;
/** The sign of "-1.3%" or "-5°", which isn't heard. */
const MINUS = /(?<![\w)%°]|[%°] )[-−](?=\$\d|\d[\d.,]*\s?[%°])/g;

/** The numbers of a report the way people say them. A limit, such as "under $48,475", stays exact. */
export function rounded(text: string): string {
  return text
    .replace(
      /\$?(\d[\d,]*(?:\.\d+)?) dollars\b(?: and (\d\d?) cents)?/gi,
      (_, dollars: string, cents?: string) =>
        `$${dollars}${cents ? `.${cents.padStart(2, "0")}` : ""}`,
    )
    .replace(
      /(?<!\b(?:than|under|over|above|below|to|least|most|exactly) )(\b(?:about|around|nearly|almost|roughly|approximately|just) )?\$(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?![\d,.]*\d|\s?(?:thousand|million|billion|trillion|[kmbt]\b))/gi,
      (all, before: string | undefined, dollars: string, cents = "") => {
        const exact = Number(dollars.replaceAll(",", "") + cents);
        if (exact < 100) return all;
        const round = exact < 10_000 ? Math.round(exact) : Number(exact.toPrecision(3));
        const about = before ?? (exact >= 10_000 && round !== exact ? "about " : "");
        return `${about}$${round.toLocaleString("en-US")}`;
      },
    )
    .replace(
      /\b[1-9]\d*\.(?!(?:25|50|75)(?!\d))\d{2,}(?=\s?(%|percent\b))/gi,
      (percent) => `${Number(Number(percent).toFixed(1))}`,
    );
}

type Sentence = { text: string; isRow: boolean };

/** What was written, as sentences: each row of a table or a list is one, with its column's name. */
function asSentences(written: string): Sentence[] {
  let columns: string[] = [];
  const lines = written.replace(EMOJI, "").split("\n");
  return lines.flatMap((line, i) => {
    if (!/[\p{L}\d]/u.test(line)) return [];
    const isTable = /^\s*\|/.test(line);
    const listed = /^\s*([-*+•]|\d+[.)])\s+/;
    let words = line.replace(/\[\d+\]\([^)]*\)/g, "").replace(listed, "");
    if (isTable) {
      const cells = line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim());
      if (/^[\s|:-]+$/.test(lines[i + 1] ?? "")) {
        columns = cells;
        return [];
      }
      const [name = "", ...rest] = cells;
      words = `${name}: ${rest.map((cell, at) => `${columns[at + 1]?.toLowerCase() ?? ""} ${cell}`.trim()).join(", ")}`;
    }
    const plain = pushText(
      { id: "said", role: "assistant", parts: [{ type: "text", text: words }] },
      Number.POSITIVE_INFINITY,
    )
      .replace(RANGE, "$1 to ")
      .replace(MINUS, "minus ")
      // "At 9 a.m. from gate C18" is one sentence.
      .replace(
        /\b([aApP])\.\s?[mM]\.(?=(\s+\p{Lu}|$)?)/gu,
        (_, letter: string, ends?: string) =>
          `${letter.toUpperCase()}M${ends === undefined ? "" : "."}`,
      )
      // "You have six events:" is a sentence of its own when it's heard.
      .replace(/:$/, ".");
    const text = /[.!?…;,]$/.test(plain) ? plain : `${plain}.`;
    return sentencesOf(text).map((text) => ({ text, isRow: isTable || listed.test(line) }));
  });
}

/** As much as fits, and a word about the rest. */
function cut(sentences: string[], length: number): string {
  const said = [...sentences];
  while (said.length > 1 && said.join(" ").length > length) said.pop();
  return `${said.join(" ")}${said.length < sentences.length ? " The rest is in the chat." : ""}`;
}

const figuresIn = (text: string) => text.match(FIGURES)?.length ?? 0;

/**
 * What a report comes to. It says that in sentences, and its tables and lists are for the eye. So
 * it's told in its own words, and nothing can be made up.
 */
function inShort(sentences: Sentence[]): string {
  const plain = sentences.filter(({ text }) => !text.endsWith("?") && !SAYS_NOTHING.test(text));
  const prose = plain.filter(({ isRow }) => !isRow);
  const [first, ...rest] = prose.length ? prose : plain.slice(0, 2);
  if (!first) return "";
  const told = [first];
  const urgent = plain.filter(({ text }) => NEEDS_THEM.test(text));
  for (const sentence of [...urgent, ...rest.filter(({ text }) => figuresIn(text) < 3)]) {
    const words = wordsIn([...told, sentence].map(({ text }) => text).join(" "));
    if (!told.includes(sentence) && words <= TOLD_WORDS) told.push(sentence);
  }
  return (
    sentences
      .filter((sentence) => told.includes(sentence))
      .map(({ text }) => text)
      .join(" ")
      // A change is said as an amount or a percentage, not as both.
      .replace(/(\$[\d,.]*\d) \((?:minus |[+-])?[\d.]+%\)/g, "$1")
  );
}

/**
 * An answer the way a person would tell it. Only a report, with more figures or words than anyone
 * can follow, is told in a few sentences, always with an offer of the rest, which stays in the chat.
 */
export function outLoud(
  asked: string,
  written: string,
  /** `hasLooked`: he looked it up. `wasShort`: his last answer was told in a few sentences. */
  { length, hasLooked, wasShort }: { length: number; hasLooked: boolean; wasShort: boolean },
): { speech: string; isShort: boolean } {
  const sentences = asSentences(written);
  const exact = sentences.map(({ text }) => text);
  const text = exact.join(" ");
  const isReport = figuresIn(text) > MOST_FIGURES || (hasLooked && wordsIn(text) > MOST_WORDS);
  if (!isReport || WANTS_EXACT.test(asked) || MUST_STAY_WHOLE.test(text)) {
    return { speech: cut(exact, length), isShort: false };
  }

  const wantsAll = WANTS_ALL.test(asked) || (wasShort && SAYS_YES.test(asked));
  if (wantsAll || ASKS_FOR_A_WHOLE.test(asked)) {
    return { speech: cut(exact.map(rounded), length), isShort: false };
  }

  // "Would you like it by sector?" is as good an offer as his own.
  const last = text
    .replace(PLEASANTRY, "")
    .match(/[^.!?]*\?\s*$/)?.[0]
    .trim();
  return { speech: `${rounded(inShort(sentences))} ${last || OFFERS_MORE}`, isShort: true };
}
