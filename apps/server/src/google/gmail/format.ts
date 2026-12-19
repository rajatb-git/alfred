import type {
  EmailAttachmentInfo,
  EmailMessageView,
  EmailSummary,
  EmailThreadView,
} from "@alfred/shared";
import { htmlToMarkdown } from "../../uploads/extract";

export type GmailHeader = { name: string; value: string };
export type GmailPart = {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPart[];
};
export type GmailMessage = {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: GmailPart;
};
export type GmailThread = { id: string; messages?: GmailMessage[] };

export const MESSAGE_BODY_CHARS = 6000;
export const THREAD_BODY_CHARS = 16_000;
const OLD_MESSAGE_CHARS = 700;

export function header(message: GmailMessage, name: string): string {
  const want = name.toLowerCase();
  return message.payload?.headers?.find((h) => h.name.toLowerCase() === want)?.value?.trim() ?? "";
}

/** The owner's local time, in a form that reads well aloud: "Sat 19 Dec 2026, 09:14". */
export function localStamp(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(date)
    .replace(/^(\w{3}),/, "$1");
}

export function timestampOf(message: GmailMessage): string {
  const ms = Number(message.internalDate);
  if (Number.isFinite(ms) && ms > 0) return new Date(ms).toISOString();
  const parsed = new Date(header(message, "Date"));
  return Number.isNaN(parsed.getTime()) ? new Date(0).toISOString() : parsed.toISOString();
}

/** Labels without the noise of Gmail's category ids. */
const visibleLabels = (ids: string[] = []) => ids.filter((id) => !id.startsWith("CATEGORY_"));

export function summarise(message: GmailMessage, account: string, timeZone: string): EmailSummary {
  const timestamp = timestampOf(message);
  const labels = message.labelIds ?? [];
  return {
    account,
    id: message.id,
    threadId: message.threadId,
    from: header(message, "From"),
    to: header(message, "To"),
    subject: header(message, "Subject") || "(no subject)",
    date: localStamp(timestamp, timeZone),
    timestamp,
    snippet: decodeEntities(message.snippet ?? ""),
    unread: labels.includes("UNREAD"),
    starred: labels.includes("STARRED"),
    labels: visibleLabels(labels),
  };
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

const decodeData = (data?: string) => (data ? Buffer.from(data, "base64url").toString("utf8") : "");

function walk(part: GmailPart | undefined, visit: (part: GmailPart) => void) {
  if (!part) return;
  visit(part);
  for (const child of part.parts ?? []) walk(child, visit);
}

const isAttachment = (part: GmailPart) =>
  Boolean(part.filename) && Boolean(part.body?.attachmentId);

/** The readable body: the plain text part, or the HTML part turned into Markdown. */
export function bodyText(message: GmailMessage): string {
  let plain = "";
  let html = "";
  walk(message.payload, (part) => {
    if (isAttachment(part)) return;
    if (part.mimeType === "text/plain" && !plain) plain = decodeData(part.body?.data);
    if (part.mimeType === "text/html" && !html) html = decodeData(part.body?.data);
  });
  const text = plain.trim()
    ? plain
    : html
      ? htmlToMarkdown(html)
      : decodeEntities(message.snippet ?? "");
  return text.replace(/\r\n/g, "\n").trim();
}

/** Drops quoted earlier messages and the signature, which threads already show once. */
export function withoutQuotes(text: string): string {
  const lines = text.split("\n");
  const nextFilled = (from: number) => {
    for (let j = from; j < lines.length; j++) if (lines[j]!.trim()) return j;
    return lines.length;
  };
  const attribution = /^On .{4,240}wrote:\s*$/;
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line === "-- " || line === "--") break;
    if (/^-{2,}\s*Original Message\s*-{2,}$/i.test(line.trim())) break;
    // "On <date>, <name> wrote:" (sometimes wrapped over two lines) before the quoted history.
    const joined = `${line.trim()} ${(lines[i + 1] ?? "").trim()}`;
    const span = attribution.test(line.trim())
      ? 1
      : /^On /.test(line.trim()) && attribution.test(joined)
        ? 2
        : 0;
    if (span && (lines[nextFilled(i + span)] ?? "").startsWith(">")) break;
    if (line.startsWith(">")) continue;
    out.push(line);
  }
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function attachmentsOf(message: GmailMessage): EmailAttachmentInfo[] {
  const found: EmailAttachmentInfo[] = [];
  walk(message.payload, (part) => {
    if (!isAttachment(part)) return;
    found.push({
      messageId: message.id,
      attachmentId: part.body!.attachmentId!,
      filename: part.filename!,
      mimeType: part.mimeType ?? "application/octet-stream",
      size: part.body?.size ?? 0,
    });
  });
  return found;
}

/** A thread for Alfred to read: newest messages whole, older ones shortened if it runs long. */
export function threadView(
  thread: GmailThread,
  account: string,
  timeZone: string,
): EmailThreadView {
  const messages = thread.messages ?? [];
  const views: EmailMessageView[] = messages.map((message) => {
    const timestamp = timestampOf(message);
    const full = withoutQuotes(bodyText(message));
    const shortened = full.length > MESSAGE_BODY_CHARS;
    const cc = header(message, "Cc");
    return {
      id: message.id,
      from: header(message, "From"),
      to: header(message, "To"),
      ...(cc ? { cc } : {}),
      date: localStamp(timestamp, timeZone),
      timestamp,
      body: shortened ? `${full.slice(0, MESSAGE_BODY_CHARS)}…` : full,
      ...(shortened ? { shortened } : {}),
      unread: (message.labelIds ?? []).includes("UNREAD"),
      attachments: attachmentsOf(message),
    };
  });
  let total = views.reduce((sum, v) => sum + v.body.length, 0);
  for (let i = 0; i < views.length - 1 && total > THREAD_BODY_CHARS; i++) {
    const view = views[i]!;
    if (view.body.length <= OLD_MESSAGE_CHARS) continue;
    total -= view.body.length - OLD_MESSAGE_CHARS;
    view.body = `${view.body.slice(0, OLD_MESSAGE_CHARS)}…`;
    view.shortened = true;
  }
  return {
    account,
    threadId: thread.id,
    subject: (messages[0] && header(messages[0], "Subject")) || "(no subject)",
    messages: views,
  };
}
