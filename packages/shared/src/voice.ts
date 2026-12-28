const YES =
  /\b(yes|yeah|yep|yup|sure|ok|okay|do it|send it|go ahead|go for it|please do|confirm(ed)?|absolutely|of course|correct|sounds good|(that|it)['’]s (right|fine|good|correct)|perfect)\b/gi;
const NO =
  /\b(no|nope|nah|not now|don['’]?t|do not|cancel|stop|wait|hold on|hang on|never ?mind|forget (it|that|about it)|leave it|skip it)\b/gi;
/** Words that change nothing: "um, yes please, Alfred", "no thanks, that's all". */
const FILLER =
  /\b(um+|uh+|er+|oh|please|alfred|thanks|thank you|now|just|then|and|that['’]s all|it|that|the)\b/gi;

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Whether nothing was said besides these phrases, and words from what he asked about. */
function isOnly(text: string, phrases: RegExp, asked: string): boolean {
  const rest = text.replace(phrases, " ");
  if (rest === text) return false;
  const known = new Set(wordsOf(asked));
  return wordsOf(rest.replace(FILLER, " ")).every((word) => known.has(word));
}

/**
 * True for a plain yes to `asked`, such as "unlock the front door". "Yes, unlock the front door"
 * is one; "yeah, but make it 7" and "okay, hold on" aren't.
 */
export function saidYes(text: string, asked = ""): boolean {
  return isOnly(text, YES, asked);
}

/** True for a plain no. "No, make it 7" isn't one: that asks for something else. */
export function saidNo(text: string, asked = ""): boolean {
  return isOnly(text.replace(YES, " "), NO, asked);
}
