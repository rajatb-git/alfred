const YES =
  /\b(yes|yeah|yep|yup|yea|uh[- ]huh|mm[- ]?hmm|sure( thing)?|for sure|why not|ok|okay|alright|all right|do (it|that|so)|send it|go( ahead| for it| on)?|please do|confirm(ed)?|definitely|absolutely|certainly|of course|exactly|correct|(sounds|looks|that['’]s|that is|it['’]s|it is) (right|fine|good|great|correct|perfect|ok|okay)|that works|(i['’]m|i am) sure|perfect|great|good|fine|cool)\b/gi;
/** Said first, it's a yes even when "cancel" or "stop" follows, if that's what he asked about. */
const CLEAR_YES =
  /^\W*((um+|uh+|oh|well)\W+)*(yes|yeah|yep|yup|yea|sure|definitely|absolutely|certainly|of course|go ahead)\b/i;
const NO =
  /\b(no|nope|nah|(?<!why )not|negative|never( ?mind)?|don['’]?t( bother)?|do not|cancel|stop|wait|hold on|hang on|forget (it|that|about it)|leave it|skip it|wrong|(i['’]m|i am) (good|fine|okay|ok))\b/gi;
/** Words that change nothing: "um, yes please, Alfred", "no thanks, not right now". */
const FILLER = new Set(
  "um umm uh uhh er oh well so hey actually please alfred thanks thank a lot of s now right yet just then and too the an to it this that these those them him her one all i i'm you can do did want said sir off for minute moment second sec".split(
    " ",
  ),
);
/** Other words for what he asks about: to "Should I unlock it?", "yes, open it" is a yes. */
const SAME = [
  "send text message email mail reply answer",
  "unlock open door",
  "delete cancel remove event appointment meeting task",
  "add put in on book create make schedule my calendar event appointment meeting",
  "change move reschedule update make event appointment meeting",
  "remove delete cancel trip",
].map((words) => words.split(" "));

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

function wordsFor(asked: string): Set<string> {
  const words = wordsOf(asked);
  return new Set([...words, ...SAME.filter(([first]) => words.includes(first!)).flat()]);
}

/** Whether there's nothing in it besides these phrases and words that were asked about. */
const isOnly = (text: string, phrases: RegExp, known: Set<string>) =>
  wordsOf(text.replace(/i['’]m\b/gi, "i").replace(phrases, " ")).every(
    (word) => FILLER.has(word) || known.has(word),
  );

/**
 * True for a plain yes to `asked`, such as "unlock the front door". "Yes, open it" is one;
 * "yeah, but make it 7" and "okay, hold on" aren't.
 */
export function saidYes(text: string, asked = ""): boolean {
  const known = wordsFor(asked);
  const isClear = CLEAR_YES.test(text);
  // "Yes, cancel it" is a yes to deleting something, and "okay, stop" never is one.
  const noes = text.match(NO) ?? [];
  if (noes.some((no) => !isClear || !wordsOf(no).every((word) => known.has(word)))) return false;
  const [verb = ""] = wordsOf(asked);
  const hasYes = Boolean(text.match(YES)) || wordsOf(text).includes(verb);
  return hasYes && isOnly(text, YES, known);
}

/** True for a plain no. "No, make it 7" isn't one: that asks for something else. */
export function saidNo(text: string, asked = ""): boolean {
  return Boolean(text.match(NO)) && isOnly(text.replace(NO, " "), YES, wordsFor(asked));
}
