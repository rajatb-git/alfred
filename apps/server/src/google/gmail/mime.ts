import { Marked } from "marked";
import { randomToken } from "../../lib/ids";

export class MimeError extends Error {
  override name = "MimeError";
}

export type Address = { name?: string; email: string };

export type OutgoingMail = {
  from: Address;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  /** The body as Markdown: sent as text/plain, with an HTML version rendered from it. */
  markdown: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: { filename: string; mimeType: string; data: Buffer }[];
};

const CRLF = "\r\n";
const EMAIL = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:]+$/;
const ATOM_SAFE = /^[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~ .]*$/;

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Raw HTML in what Alfred wrote is shown as text, never passed through.
const markdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: { html: ({ text }) => escapeHtml(text) },
});

const isAscii = (text: string) => !/[^\x20-\x7e]/.test(text);

/** Header values on one line, with CR and LF gone so nobody can add headers. */
const oneLine = (value: string) => value.replace(/\s*[\r\n]+\s*/g, " ").trim();

/** RFC 2047: plain ASCII stays as it is; anything else becomes UTF-8 encoded words. */
export function encodeHeader(value: string): string {
  const text = oneLine(value);
  if (isAscii(text)) return text;
  const words: string[] = [];
  let chunk = "";
  for (const char of text) {
    if (Buffer.byteLength(chunk + char) > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += char;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString("base64")}?=`).join(`${CRLF} `);
}

function phrase(name: string): string {
  const clean = oneLine(name);
  if (!isAscii(clean)) return encodeHeader(clean);
  if (ATOM_SAFE.test(clean) && !clean.includes(".")) return clean;
  return `"${clean.replace(/["\\]/g, "\\$&")}"`;
}

export const formatAddress = (a: Address) => (a.name ? `${phrase(a.name)} <${a.email}>` : a.email);

/** Splits "A <a@x>, "B, C" <b@x>, c@x" style lists, respecting quotes and angle brackets. */
export function parseAddressList(values: string[]): Address[] {
  const out: Address[] = [];
  for (const value of values) {
    let current = "";
    let quoted = false;
    let angled = false;
    const items: string[] = [];
    for (const char of value) {
      if (char === '"') quoted = !quoted;
      else if (char === "<" && !quoted) angled = true;
      else if (char === ">" && !quoted) angled = false;
      if ((char === "," || char === ";") && !quoted && !angled) {
        items.push(current);
        current = "";
      } else current += char;
    }
    items.push(current);
    for (const raw of items.map((item) => item.trim()).filter(Boolean)) {
      const match = /^(.*?)\s*<([^>]+)>$/.exec(raw);
      const email = (match ? match[2]! : raw).trim();
      const name = match?.[1]
        ?.trim()
        .replace(/^"(.*)"$/, "$1")
        .replace(/\\(.)/g, "$1");
      if (!EMAIL.test(email)) throw new MimeError(`"${raw}" isn't an email address.`);
      out.push(name ? { name, email } : { email });
    }
  }
  return out;
}

const base64Lines = (data: Buffer) =>
  data
    .toString("base64")
    .replace(/.{1,76}/g, "$&\r\n")
    .trimEnd();

function filenameParams(filename: string): { type: string; disposition: string } {
  const clean = oneLine(filename).replace(/[\\/]/g, "_") || "attachment";
  if (isAscii(clean)) {
    const quoted = `"${clean.replace(/["\\]/g, "\\$&")}"`;
    return { type: `name=${quoted}`, disposition: `filename=${quoted}` };
  }
  return {
    type: `name="${encodeHeader(clean)}"`,
    disposition: `filename*=UTF-8''${encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
  };
}

function htmlDocument(body: string): string {
  return `<!doctype html><html><body><div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5">${body}</div></body></html>`;
}

/** The message as RFC 5322 text with CRLF line endings. */
export function renderMime(mail: OutgoingMail): string {
  const to = parseAddressList(mail.to);
  const cc = parseAddressList(mail.cc ?? []);
  const bcc = parseAddressList(mail.bcc ?? []);
  if (!to.length && !cc.length && !bcc.length) {
    throw new MimeError("An email needs at least one recipient.");
  }
  const headers = [
    `From: ${formatAddress(mail.from)}`,
    ...(to.length ? [`To: ${to.map(formatAddress).join(", ")}`] : []),
    ...(cc.length ? [`Cc: ${cc.map(formatAddress).join(", ")}`] : []),
    ...(bcc.length ? [`Bcc: ${bcc.map(formatAddress).join(", ")}`] : []),
    `Subject: ${encodeHeader(mail.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    ...(mail.inReplyTo ? [`In-Reply-To: ${oneLine(mail.inReplyTo)}`] : []),
    ...(mail.references?.length ? [`References: ${mail.references.map(oneLine).join(" ")}`] : []),
    "MIME-Version: 1.0",
  ];

  const text = mail.markdown.replace(/\r?\n/g, CRLF);
  const html = htmlDocument(markdown.parse(mail.markdown, { async: false }) as string);
  const alt = `=_alt_${randomToken(12)}`;
  const alternative = [
    `--${alt}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(Buffer.from(text)),
    `--${alt}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(Buffer.from(html)),
    `--${alt}--`,
  ].join(CRLF);

  const attachments = mail.attachments ?? [];
  if (!attachments.length) {
    return [
      ...headers,
      `Content-Type: multipart/alternative; boundary="${alt}"`,
      "",
      alternative,
      "",
    ].join(CRLF);
  }
  const mixed = `=_mixed_${randomToken(12)}`;
  const parts = attachments.map((file) => {
    const params = filenameParams(file.filename);
    return [
      `--${mixed}`,
      `Content-Type: ${oneLine(file.mimeType) || "application/octet-stream"}; ${params.type}`,
      `Content-Disposition: attachment; ${params.disposition}`,
      "Content-Transfer-Encoding: base64",
      "",
      base64Lines(file.data),
    ].join(CRLF);
  });
  return [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${mixed}"`,
    "",
    `--${mixed}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    "",
    alternative,
    ...parts,
    `--${mixed}--`,
    "",
  ].join(CRLF);
}

/** The message as Gmail's `raw` field wants it: base64url. */
export const buildMime = (mail: OutgoingMail): string =>
  Buffer.from(renderMime(mail)).toString("base64url");
