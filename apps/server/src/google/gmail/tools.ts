import type {
  EmailSummary,
  EmailThreadView,
  GmailSearchResult,
  ReplyPreview,
  SentMailResult,
  UploadRecord,
} from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import type { RequestContext } from "@mastra/core/request-context";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { readContext } from "../../agent/context";
import { registerToolset } from "../../agent/toolsets";
import { allMailClients, getMailClient, type MailClient } from "../../icloud/client";
import { savedICloud } from "../../icloud/imap";
import { mapLimit } from "../../lib/map-limit";
import { services } from "../../services";
import { getUpload, readUploadBytes, saveUpload } from "../../uploads/store";
import { describeAccounts, listAccounts } from "../accounts";
import { type GoogleClient, getGoogleClient, googleErrorMessage } from "../client";
import { findContacts } from "../contacts/tools";
import {
  attachmentsOf,
  type GmailMessage,
  type GmailThread,
  header,
  summarise,
  threadView,
} from "./format";
import { MimeError, type OutgoingMail, parseAddressList, renderMime } from "./mime";

export const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const GMAIL_UPLOAD = "https://gmail.googleapis.com/upload/gmail/v1/users/me";
/** Above this a message goes up as an upload rather than inside JSON. */
const INLINE_RAW_BYTES = 4 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES = 24 * 1024 * 1024;

function timezoneOf(requestContext?: RequestContext): string {
  try {
    return readContext(requestContext).timezone;
  } catch {
    return "UTC";
  }
}

const recipients = z
  .union([z.string(), z.array(z.string())])
  .describe(
    `One address, a comma-separated list, or a list. "Name <a@b.com>" works, and so does a name alone: it's looked up in their contacts.`,
  );
const asList = (value?: string | string[]) =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];
const accountField = z
  .string()
  .optional()
  .describe("Account email or label; leave out for the default (or all, when searching)");

async function searchOne(
  client: MailClient,
  query: string,
  max: number,
  timeZone: string,
  signal?: AbortSignal,
): Promise<EmailSummary[]> {
  const list = await client.request<{ messages?: { id: string; threadId: string }[] }>(
    "GET",
    `${GMAIL}/messages`,
    { query: { q: query, maxResults: Math.min(max * 2, 50) }, signal },
  );
  // Gmail lists messages newest first; one row per conversation, as Gmail itself shows them.
  const seen = new Set<string>();
  const firsts = (list.messages ?? []).filter((m) => !seen.has(m.threadId) && seen.add(m.threadId));
  const messages = await mapLimit(firsts.slice(0, max), 5, (m) =>
    client.request<GmailMessage>("GET", `${GMAIL}/messages/${m.id}`, {
      query: { format: "metadata", metadataHeaders: ["From", "To", "Subject", "Date"] },
      signal,
    }),
  );
  return messages.map((message) => summarise(message, client.account.email, timeZone));
}

/** Searches the named account, or every account at once, newest first. */
async function searchMail(
  query: string,
  options: { account?: string; max?: number; timeZone: string; signal?: AbortSignal },
): Promise<GmailSearchResult> {
  const max = options.max ?? 10;
  const clients = options.account ? [await getMailClient(options.account)] : await allMailClients();
  if (!clients.length) return { query, results: [], error: "No email account is connected." };
  const settled = await Promise.allSettled(
    clients.map((client) => searchOne(client, query, max, options.timeZone, options.signal)),
  );
  const results: EmailSummary[] = [];
  const errors: { account: string; error: string }[] = [];
  settled.forEach((outcome, i) => {
    if (outcome.status === "fulfilled") results.push(...outcome.value);
    else
      errors.push({
        account: clients[i]!.account.email,
        error: googleErrorMessage(outcome.reason),
      });
  });
  results.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return { query, results: results.slice(0, max), ...(errors.length ? { errors } : {}) };
}

async function loadAttachments(ids: string[] = []) {
  const { db, config } = services();
  const files: OutgoingMail["attachments"] = [];
  let total = 0;
  for (const id of ids) {
    const record = await getUpload(db, id);
    if (!record) throw new MimeError(`There's no uploaded file with id ${id}.`);
    total += record.size;
    if (total > MAX_ATTACHMENT_BYTES)
      throw new MimeError("Attachments can add up to 24 MB at most.");
    files.push({
      filename: record.name,
      mimeType: record.mime,
      data: await readUploadBytes(config.dataDir, id),
    });
  }
  return files;
}

/** Sends or saves a message, inline when it's small and as an upload when it's large. */
async function postMessage(
  client: GoogleClient,
  kind: "send" | "draft",
  mail: OutgoingMail,
  threadId?: string,
  signal?: AbortSignal,
): Promise<{ id: string; threadId?: string; message?: { id: string; threadId: string } }> {
  const raw = renderMime(mail);
  const path = kind === "send" ? "messages/send" : "drafts";
  if (Buffer.byteLength(raw) <= INLINE_RAW_BYTES) {
    const message = {
      raw: Buffer.from(raw).toString("base64url"),
      ...(threadId ? { threadId } : {}),
    };
    return client.request("POST", `${GMAIL}/${path}`, {
      body: kind === "send" ? message : { message },
      signal,
    });
  }
  const boundary = `alfred_${Date.now().toString(36)}`;
  const metadata =
    kind === "send" ? (threadId ? { threadId } : {}) : { message: threadId ? { threadId } : {} };
  const data = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(metadata),
    `--${boundary}`,
    "Content-Type: message/rfc822",
    "",
    raw,
    `--${boundary}--`,
    "",
  ].join("\r\n");
  return client.request("POST", `${GMAIL_UPLOAD}/${path}`, {
    query: { uploadType: "multipart" },
    raw: { contentType: `multipart/related; boundary=${boundary}`, data },
    signal,
  });
}

const fromOf = (client: GoogleClient) => ({
  name: client.account.name,
  email: client.account.email,
});

/** Who a reply goes to, worked out the way Gmail does, so the approval card can show it. */
export async function replyContext(
  client: GoogleClient,
  threadId: string,
  replyAll: boolean,
  signal?: AbortSignal,
): Promise<ReplyPreview & { inReplyTo?: string; references: string[] }> {
  const thread = await client.request<GmailThread>("GET", `${GMAIL}/threads/${threadId}`, {
    query: {
      format: "metadata",
      metadataHeaders: ["From", "To", "Cc", "Reply-To", "Subject", "Message-ID", "References"],
    },
    signal,
  });
  const last = thread.messages?.at(-1);
  if (!last) throw new MimeError("That thread has no messages to reply to.");
  const me = client.account.email.toLowerCase();
  const list = (value: string) => (value ? parseAddressList([value]) : []);
  const fromMe = list(header(last, "From")).some((a) => a.email.toLowerCase() === me);
  const others = (addresses: { email: string; name?: string }[]) =>
    addresses.filter((a) => a.email.toLowerCase() !== me);
  const format = (a: { email: string; name?: string }) =>
    a.name ? `${a.name} <${a.email}>` : a.email;

  let to = fromMe
    ? list(header(last, "To"))
    : list(header(last, "Reply-To") || header(last, "From"));
  let cc: { email: string; name?: string }[] = [];
  if (replyAll) {
    const taken = new Set(to.map((a) => a.email.toLowerCase()));
    cc = others([...(fromMe ? [] : list(header(last, "To"))), ...list(header(last, "Cc"))]).filter(
      (a) => !taken.has(a.email.toLowerCase()) && taken.add(a.email.toLowerCase()),
    );
  }
  to = fromMe ? to : others(to).length ? others(to) : to;
  const subject = header(last, "Subject") || header(thread.messages![0]!, "Subject");
  const messageId = header(last, "Message-ID");
  const references = [
    ...header(last, "References").split(/\s+/).filter(Boolean),
    ...(messageId ? [messageId] : []),
  ];
  return {
    account: client.account.email,
    threadId,
    to: to.map(format),
    cc: cc.map(format),
    subject: /^re:/i.test(subject) ? subject : `Re: ${subject || "(no subject)"}`,
    ...(messageId ? { inReplyTo: messageId } : {}),
    references,
  };
}

const failure = (error: unknown): { error: string } => ({ error: googleErrorMessage(error) });

export const gmailSearchTool = createTool({
  id: TOOL.gmailSearch,
  description:
    "Search the owner's email, in Gmail and iCloud Mail, with Gmail search syntax (from:, to:, subject:, is:unread, newer_than:7d, has:attachment). Without an account it searches every connected account. Only narrow it by time, folder or subject when the owner did, and say how you narrowed it.",
  inputSchema: z.object({
    query: z.string().describe('Gmail search, for example "is:unread newer_than:2d"'),
    account: accountField,
    max: z.number().int().min(1).max(25).optional().describe("How many conversations (default 10)"),
  }),
  execute: async (
    { query, account, max },
    { requestContext, abortSignal },
  ): Promise<GmailSearchResult> => {
    try {
      return await searchMail(query, {
        account,
        max,
        timeZone: timezoneOf(requestContext),
        signal: abortSignal,
      });
    } catch (error) {
      return { query, results: [], ...failure(error) };
    }
  },
});

export const gmailReadThreadTool = createTool({
  id: TOOL.gmailReadThread,
  description:
    "Read a whole email conversation by its threadId from gmail_search. Pass the account the search result named.",
  inputSchema: z.object({ threadId: z.string(), account: accountField }),
  execute: async (
    { threadId, account },
    { requestContext, abortSignal },
  ): Promise<EmailThreadView> => {
    try {
      const client = await getMailClient(account);
      const thread = await client.request<GmailThread>("GET", `${GMAIL}/threads/${threadId}`, {
        query: { format: "full" },
        signal: abortSignal,
      });
      return threadView(thread, client.account.email, timezoneOf(requestContext));
    } catch (error) {
      return { account: account ?? "", threadId, subject: "", messages: [], ...failure(error) };
    }
  },
});

export const gmailGetAttachmentTool = createTool({
  id: TOOL.gmailGetAttachment,
  description:
    "Bring an email attachment into the chat as an uploaded file, so it can be read with read_attachment or sent on.",
  inputSchema: z.object({
    messageId: z.string(),
    attachmentId: z.string().optional(),
    filename: z.string().optional().describe("The attachment's file name, if the id is unknown"),
    account: accountField,
  }),
  execute: async (
    { messageId, attachmentId, filename, account },
    { abortSignal },
  ): Promise<{ upload?: UploadRecord; note?: string; error?: string }> => {
    try {
      const client = await getMailClient(account);
      const message = await client.request<GmailMessage>("GET", `${GMAIL}/messages/${messageId}`, {
        query: { format: "full" },
        signal: abortSignal,
      });
      const all = attachmentsOf(message);
      // Gmail's attachment ids can change between reads, so the file name is a fallback match.
      const info =
        all.find((a) => a.attachmentId === attachmentId) ??
        all.find((a) => filename && a.filename.toLowerCase() === filename.toLowerCase()) ??
        (all.length === 1 ? all[0] : undefined);
      if (!info) {
        return {
          error: `That email has no such attachment. It has: ${all.map((a) => a.filename).join(", ") || "none"}.`,
        };
      }
      const { config, db } = services();
      if (info.size > config.uploadMaxBytes) {
        return { error: `${info.filename} is too large to bring into the chat.` };
      }
      const body = await client.request<{ data: string }>(
        "GET",
        `${GMAIL}/messages/${messageId}/attachments/${info.attachmentId}`,
        { signal: abortSignal },
      );
      const upload = await saveUpload(db, config.dataDir, {
        name: info.filename,
        mime: info.mimeType,
        data: Buffer.from(body.data, "base64url"),
      });
      return {
        upload,
        note: `Saved as upload ${upload.id}. Read it with read_attachment, or attach it to an email with attachmentIds.`,
      };
    } catch (error) {
      return failure(error);
    }
  },
});

const draftSchema = z.object({
  to: recipients,
  cc: recipients.optional(),
  bcc: recipients.optional(),
  subject: z.string(),
  body: z.string().describe("The message in Markdown; it's sent as text and HTML"),
  attachmentIds: z.array(z.string()).optional().describe("Upload ids (upl_...) to attach"),
  account: accountField,
});

async function compose(
  input: z.infer<typeof draftSchema>,
): Promise<{ client: GoogleClient; mail: OutgoingMail; attachments: string[] }> {
  const client = await getGoogleClient(input.account);
  const files = await loadAttachments(input.attachmentIds);
  const mail: OutgoingMail = {
    from: fromOf(client),
    to: asList(input.to),
    cc: asList(input.cc),
    bcc: asList(input.bcc),
    subject: input.subject,
    markdown: input.body,
    attachments: files,
  };
  return { client, mail, attachments: (files ?? []).map((f) => f.filename) };
}

type Recipients = { to: string[]; cc: string[]; bcc: string[] };

/**
 * Who an email is for, with a name such as "Priya" turned into the one address it has in the
 * owner's contacts. With none, or several, it says what to ask, and nothing may be sent.
 */
export async function recipientsOf(
  { to, cc, bcc }: Pick<z.infer<typeof draftSchema>, "to" | "cc" | "bcc">,
  signal?: AbortSignal,
): Promise<Recipients | { problem: string }> {
  const problems: string[] = [];
  const addressed = async (value?: string | string[]) => {
    const people = asList(value)
      // One string can list several, with commas that aren't inside quotes between them.
      .flatMap((who) => who.split(/[,;](?=(?:[^"]*"[^"]*")*[^"]*$)/))
      .map((who) => who.trim())
      .filter(Boolean);
    const list: string[] = [];
    for (const who of people) {
      if (who.includes("@")) {
        list.push(who);
        continue;
      }
      const { contacts } = await findContacts(who, signal);
      const found = new Map<string, string>();
      for (const { name, emails = [] } of contacts) {
        // Without what kind it is, as in "priya@example.com (work)".
        for (const email of emails) found.set(email.split(" ")[0]!.toLowerCase(), name);
      }
      const known = [...found].map(([email, name]) => `"${name.replace(/"/g, "")}" <${email}>`);
      if (known.length === 1) list.push(known[0]!);
      else if (known.length) problems.push(`Ask which one they mean: ${known.join(" or ")}.`);
      else
        problems.push(`"${who}" isn't an email address, and isn't in their contacts. Ask for it.`);
    }
    return list;
  };
  const recipients = {
    to: await addressed(to),
    cc: await addressed(cc),
    bcc: await addressed(bcc),
  };
  if (!problems.length) return recipients;
  // Small models read past a mild word and tell the owner it was sent.
  return {
    problem: `NOT SENT. The email has not gone, so don't say it has. ${problems.join(" ")}`,
  };
}

export const gmailCreateDraftTool = createTool({
  id: TOOL.gmailCreateDraft,
  description:
    "Save an email as a Gmail draft without sending it. Prefer this when the owner wants to review or edit before sending.",
  inputSchema: draftSchema,
  execute: async (input, { abortSignal }): Promise<SentMailResult> => {
    try {
      const who = await recipientsOf(input, abortSignal);
      if ("problem" in who) return { error: who.problem };
      const { client, mail, attachments } = await compose({ ...input, ...who });
      const draft = (await postMessage(client, "draft", mail, undefined, abortSignal)) as {
        id: string;
        message?: { id: string; threadId: string };
      };
      return {
        account: client.account.email,
        draftId: draft.id,
        id: draft.message?.id,
        threadId: draft.message?.threadId,
        to: mail.to,
        subject: mail.subject,
        attachments,
      };
    } catch (error) {
      return failure(error);
    }
  },
});

export const gmailSendTool = createTool({
  id: TOOL.gmailSend,
  description: "Send a new email. The owner approves it before it goes.",
  inputSchema: draftSchema,
  // Without an address for everyone it's never sent, so there's nothing to approve yet.
  requireApproval: async (input) => !("problem" in (await recipientsOf(input))),
  execute: async (input, { abortSignal }): Promise<SentMailResult> => {
    try {
      const who = await recipientsOf(input, abortSignal);
      if ("problem" in who) return { error: who.problem };
      const { client, mail, attachments } = await compose({ ...input, ...who });
      const sent = await postMessage(client, "send", mail, undefined, abortSignal);
      return {
        account: client.account.email,
        id: sent.id,
        threadId: sent.threadId,
        to: mail.to,
        subject: mail.subject,
        attachments,
      };
    } catch (error) {
      return failure(error);
    }
  },
});

export const gmailReplyTool = createTool({
  id: TOOL.gmailReply,
  description:
    "Reply in an email conversation. Recipients and subject come from the thread; set replyAll to include everyone. The owner approves it first.",
  inputSchema: z.object({
    threadId: z.string(),
    body: z.string().describe("The reply in Markdown"),
    replyAll: z.boolean().optional(),
    attachmentIds: z.array(z.string()).optional(),
    account: accountField,
  }),
  requireApproval: true,
  execute: async (
    { threadId, body, replyAll, attachmentIds, account },
    { abortSignal },
  ): Promise<SentMailResult> => {
    try {
      const client = await getGoogleClient(account);
      const context = await replyContext(client, threadId, Boolean(replyAll), abortSignal);
      const files = await loadAttachments(attachmentIds);
      const mail: OutgoingMail = {
        from: fromOf(client),
        to: context.to,
        cc: context.cc,
        subject: context.subject,
        markdown: body,
        inReplyTo: context.inReplyTo,
        references: context.references,
        attachments: files,
      };
      const sent = await postMessage(client, "send", mail, threadId, abortSignal);
      return {
        account: client.account.email,
        id: sent.id,
        threadId: sent.threadId ?? threadId,
        to: [...context.to, ...context.cc],
        subject: context.subject,
        attachments: (files ?? []).map((f) => f.filename),
      };
    } catch (error) {
      return failure(error);
    }
  },
});

const SYSTEM_LABELS = new Set([
  "INBOX",
  "UNREAD",
  "STARRED",
  "IMPORTANT",
  "SPAM",
  "TRASH",
  "SENT",
  "DRAFT",
]);

async function labelIds(
  client: GoogleClient,
  names: string[],
  create: boolean,
  signal?: AbortSignal,
) {
  if (!names.length) return [];
  const { labels = [] } = await client.request<{ labels?: { id: string; name: string }[] }>(
    "GET",
    `${GMAIL}/labels`,
    { signal },
  );
  const ids: string[] = [];
  for (const name of names) {
    const upper = name.trim().toUpperCase();
    if (SYSTEM_LABELS.has(upper)) {
      ids.push(upper);
      continue;
    }
    const found = labels.find((l) => l.name.toLowerCase() === name.trim().toLowerCase());
    if (found) ids.push(found.id);
    else if (create) {
      const made = await client.request<{ id: string }>("POST", `${GMAIL}/labels`, {
        body: {
          name: name.trim(),
          labelListVisibility: "labelShow",
          messageListVisibility: "show",
        },
        signal,
      });
      ids.push(made.id);
    }
  }
  return ids;
}

export const gmailModifyTool = createTool({
  id: TOOL.gmailModify,
  description:
    "Change emails: archive, mark read or unread, add or remove labels (by name), or move to trash. Use message ids from gmail_search. The owner approves it first.",
  inputSchema: z.object({
    messageIds: z.array(z.string()).min(1).max(100),
    archive: z.boolean().optional(),
    markRead: z.boolean().optional().describe("true marks read, false marks unread"),
    addLabels: z.array(z.string()).optional(),
    removeLabels: z.array(z.string()).optional(),
    trash: z.boolean().optional(),
    account: accountField,
  }),
  requireApproval: true,
  execute: async (
    input,
    { abortSignal },
  ): Promise<{ account?: string; changed?: number; summary?: string; error?: string }> => {
    try {
      const client = await getGoogleClient(input.account);
      if (input.trash) {
        await mapLimit(input.messageIds, 5, (id) =>
          client.request("POST", `${GMAIL}/messages/${id}/trash`, { signal: abortSignal }),
        );
        return {
          account: client.account.email,
          changed: input.messageIds.length,
          summary: `Moved ${input.messageIds.length === 1 ? "1 email" : `${input.messageIds.length} emails`} to the trash.`,
        };
      }
      const add = await labelIds(client, input.addLabels ?? [], true, abortSignal);
      const remove = await labelIds(client, input.removeLabels ?? [], false, abortSignal);
      if (input.archive) remove.push("INBOX");
      if (input.markRead === true) remove.push("UNREAD");
      if (input.markRead === false) add.push("UNREAD");
      if (!add.length && !remove.length)
        return { error: "Nothing to change: say what to do with the emails." };
      await client.request("POST", `${GMAIL}/messages/batchModify`, {
        body: {
          ids: input.messageIds,
          addLabelIds: [...new Set(add)],
          removeLabelIds: [...new Set(remove)],
        },
        signal: abortSignal,
      });
      const done = [
        input.archive && "archived",
        input.markRead === true && "marked read",
        input.markRead === false && "marked unread",
        input.addLabels?.length && `labelled ${input.addLabels.join(", ")}`,
        input.removeLabels?.length && `unlabelled ${input.removeLabels.join(", ")}`,
      ].filter(Boolean);
      const count = input.messageIds.length === 1 ? "1 email" : `${input.messageIds.length} emails`;
      return {
        account: client.account.email,
        changed: input.messageIds.length,
        summary: `${count} ${done.join(", ")}.`,
      };
    } catch (error) {
      return failure(error);
    }
  },
});

registerToolset({
  id: "gmail",
  summary:
    "the owner's email: what someone wrote, quoted, asked or sent them, as in 'how much did Sam quote for the roof?'; and to search, read, draft, send, reply, label and archive",
  describe: async () => {
    const { db } = services();
    const iCloud = (await savedICloud(db))?.email;
    const accounts = [await describeAccounts(db), iCloud && `${iCloud} (iCloud, only to read)`]
      .filter(Boolean)
      .join(", ");
    return accounts
      ? `gmail_*: the owner's email in ${accounts}. Search before reading; drafts need no approval, sending, replying and changes are approved by the owner. To write to someone they only name, use the name: it's looked up in their contacts, and they see the address before it goes. Never guess an address.`
      : null;
  },
  tools: async () => {
    const { db } = services();
    const hasGoogle = (await listAccounts(db)).length > 0;
    if (!hasGoogle && !(await savedICloud(db))) return {};
    const reading = {
      [TOOL.gmailSearch]: gmailSearchTool,
      [TOOL.gmailReadThread]: gmailReadThreadTool,
      [TOOL.gmailGetAttachment]: gmailGetAttachmentTool,
    };
    if (!hasGoogle) return reading;
    return {
      ...reading,
      [TOOL.gmailCreateDraft]: gmailCreateDraftTool,
      [TOOL.gmailSend]: gmailSendTool,
      [TOOL.gmailReply]: gmailReplyTool,
      [TOOL.gmailModify]: gmailModifyTool,
    };
  },
});
