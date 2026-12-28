/** Emoji, several in a row as one. */
export const EMOJI =
  /(\s*(\p{Extended_Pictographic}|\p{Regional_Indicator})(\u{FE0F}|\u{200D}|\p{Emoji_Modifier})*)+/gu;

/**
 * Text to be heard once, such as before a yes: an address on the web is only "a link", an emoji is
 * told of, and it ends with a full stop.
 */
export function forTheEar(text: string): string {
  const said = text
    .replace(/(https?:\/\/|www\.)\S+/g, "a link")
    .replace(EMOJI, ", an emoji")
    .replace(/^[\s,]+/, "")
    .trim();
  return /[.!?…]$/.test(said) ? said : `${said}.`;
}
