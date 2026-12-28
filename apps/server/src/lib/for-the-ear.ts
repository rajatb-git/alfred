/** Text to be heard once: an address on the web is only "a link", and it ends with a full stop. */
export function forTheEar(text: string): string {
  const said = text.replace(/(https?:\/\/|www\.)\S+/g, "a link").trim();
  return /[.!?…]$/.test(said) ? said : `${said}.`;
}
