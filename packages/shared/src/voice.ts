const YES =
  /^\s*(yes|yeah|yep|yup|sure|ok|okay|do it|go ahead|please do|confirm(ed)?|absolutely|of course)\b/i;
const BUT_NOT = /\b(no|not|don't|dont|cancel|stop|wait|never)\b/i;

/** True when what was said is a plain yes. Anything else counts as no. */
export function saidYes(text: string): boolean {
  return YES.test(text) && !BUT_NOT.test(text);
}
