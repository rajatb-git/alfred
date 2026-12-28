const YES =
  /\b(yes|yeah|yep|yup|yea|uh[- ]huh|mm[- ]?hmm|sure( thing)?|for sure|why not|ok|okay|alright|all right|do (it|that|so)|send it( off)?|you can|go (ahead|for it)|let (him|her|them) know|please do|confirm(ed)?|definitely|absolutely|certainly|of course|exactly|correct(?! (it|this|that|the)\b)|(sounds|looks) (right|fine|good|great)|(that['’]?s|that is) (right|fine|good|great|correct|perfect)|it is correct|that works|(i['’]?m|i am) sure|perfect|great|good|fine|cool)\b/gi;
/** Said first, it's a yes even when "cancel" or "stop" follows, if that's what he asked about. */
const CLEAR_YES =
  /^\W*((um+|uh+|oh|well)\W+)*(yes|yeah|yep|yup|yea|sure|definitely|absolutely|certainly|of course|go ahead)\b/i;
const NO =
  /\b(no|nope|nah|(?<!why )not|negative|never( ?mind)?|don['’]?t( bother)?|do not|cancel|stop|wait|hold on|hang on|(one|a|half a|another) (sec|second|moment|minute)|forget (it|that|about it)|leave it|skip it|wrong)\b/gi;
/** "That's okay, thanks" turns something down, unless a yes came first. */
const POLITE_NO =
  /\b((it|that)['’]?s (ok|okay|alright|all right|all)|it['’]?s fine|(i['’]?m|i am) (good|fine|okay|ok))\b/gi;
/** "Did you send it" asks, also without a question mark, as speech is heard without them. */
const ASKS =
  /\?\s*$|^\W*(did|do(?! (it|that|so)\b)|does|have|has|is|are|was|were|can|could|will|would|should|what|who|when|where|which|why(?! not)|how)\b/i;

const words = (text: string) => new Set(text.split(" "));
/** Words that change nothing: "um, yes please, Alfred". Each one here lets more pass as a yes. */
const FILLER = words(
  "um umm uh uhh er oh please alfred thanks thank you s now then the to it this that these those him her them sir",
);
/** After a clear yes also "yes, I do" and "yes, I want you to". */
const FILLER_AFTER_YES = words("i do want a lot very much said all just well and right");
/** A no is safe, so more goes with it: "no, not that one, leave it for now". */
const FILLER_WITH_NO = words(
  "i m a so well just and all actually yet for minute moment second sec one said do on right",
);
/** Other words for what he asks about: to "Should I unlock it?", "yes, open it" is a yes. */
const SAME = [
  "send text message email mail reply answer tell",
  "unlock open door",
  "delete cancel remove event appointment meeting task",
  "add put in on book create schedule my calendar event appointment meeting",
  "change move reschedule update event appointment meeting",
].map((group) => group.split(" "));

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The words that belong to what he asks. The other words for it only count with a clear yes or no. */
function wordsFor(asked: string, isClear = true): Set<string> {
  const all = wordsOf(asked);
  const same = isClear ? SAME.filter(([first]) => all.includes(first!)).flat() : [];
  return new Set([...all, ...same]);
}

/**
 * True for a plain yes to `asked`, such as "unlock the front door". "Yes, open it" is one;
 * "yeah, but make it 7", "okay, one second" and "okay, go right", said to a driver, aren't.
 */
export function saidYes(text: string, asked = ""): boolean {
  if (ASKS.test(text)) return false;
  const isClear = CLEAR_YES.test(text);
  const known = wordsFor(asked, isClear);
  if (!isClear && text.match(POLITE_NO)) return false;
  // "Yes, cancel it" is a yes to deleting something, and "okay, stop" never is one.
  const noes = text.match(NO) ?? [];
  if (noes.some((no) => !isClear || !wordsOf(no).every((word) => known.has(word)))) return false;
  const [verb = ""] = wordsOf(asked);
  if (!text.match(YES) && !wordsOf(text).includes(verb)) return false;
  return wordsOf(text.replace(YES, " ")).every(
    (word) => FILLER.has(word) || known.has(word) || (isClear && FILLER_AFTER_YES.has(word)),
  );
}

/** True for a plain no. "No, make it 7" isn't one: that asks for something else. */
export function saidNo(text: string, asked = ""): boolean {
  const known = wordsFor(asked);
  const isClear = CLEAR_YES.test(text);
  const rest = (isClear ? text : text.replace(POLITE_NO, " ")).replace(NO, " ");
  if (rest === text || saidYes(text, asked)) return false;
  return wordsOf(rest.replace(YES, " ")).every(
    (word) => FILLER.has(word) || FILLER_WITH_NO.has(word) || known.has(word),
  );
}
