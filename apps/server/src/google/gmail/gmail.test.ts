import type {
  EmailThreadView,
  GmailSearchResult,
  SentMailResult,
  UploadRecord,
} from "@alfred/shared";
import { simpleParser } from "mailparser";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeRequestContext } from "../../agent/context";
import { buildTools } from "../../agent/toolsets";
import { createFakeGoogle, type FakeGoogle } from "../../testing/fake-google";
import { createHarness, type Harness } from "../../testing/harness";
import { saveUpload } from "../../uploads/store";
import { saveAccount } from "../accounts";
import { clearAccessTokens } from "../client";
import { setGoogleFetch } from "../http";
import {
  gmailCreateDraftTool,
  gmailGetAttachmentTool,
  gmailModifyTool,
  gmailReadThreadTool,
  gmailReplyTool,
  gmailSearchTool,
  gmailSendTool,
} from "./tools";

const ENV = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" };
const b64 = (text: string) => Buffer.from(text).toString("base64url");

const ctx = makeRequestContext({
  threadId: "t1",
  modelId: "fake",
  think: false,
  toolsets: ["gmail"],
  timezone: "Europe/London",
  now: new Date("2026-12-19T09:00:00Z"),
});

// biome-ignore lint/suspicious/noExplicitAny: tools are called directly, as Mastra would
const run = <T>(tool: { execute?: any }, input: unknown) =>
  tool.execute(input, { requestContext: ctx }) as Promise<T>;

let google: FakeGoogle;
let h: Harness;

async function connect(email: string, label?: string) {
  const account = await saveAccount(h.services.db, {
    email,
    name: email.startsWith("me@work") ? "Alex at Work" : "Alex",
    scopes: [],
    refreshToken: `refresh-${email}`,
  });
  if (label) {
    await h.services.db.execute({
      sql: "UPDATE google_accounts SET label = ? WHERE id = ?",
      args: [label, account.id],
    });
  }
  return account;
}

type Fixture = {
  id: string;
  threadId: string;
  at: string;
  from: string;
  subject: string;
  labels?: string[];
};

/** Gives an account a mailbox: the list endpoint returns ids, the message endpoint the metadata. */
function mailbox(email: string, messages: Fixture[]) {
  google.on("GET", /\/gmail\/v1\/users\/me\/messages$/, (req) => {
    if (req.email !== email) return undefined;
    return { messages: messages.map(({ id, threadId }) => ({ id, threadId })) };
  });
  google.on("GET", /\/gmail\/v1\/users\/me\/messages\/[^/]+$/, (req) => {
    const found = messages.find((m) => req.url.pathname.endsWith(`/${m.id}`));
    if (req.email !== email || !found) return undefined;
    return {
      id: found.id,
      threadId: found.threadId,
      internalDate: String(Date.parse(found.at)),
      labelIds: found.labels ?? ["INBOX"],
      snippet: `About ${found.subject} &amp; more`,
      payload: {
        headers: [
          { name: "From", value: found.from },
          { name: "To", value: email },
          { name: "Subject", value: found.subject },
        ],
      },
    };
  });
}

beforeEach(async () => {
  google = createFakeGoogle();
  setGoogleFetch(google.fetcher);
  clearAccessTokens();
  h = await createHarness({ env: ENV });
});

afterEach(() => setGoogleFetch(null));

describe("Gmail tools", () => {
  it("searches every account at once, newest first, one row per conversation", async () => {
    await connect("me@work.example", "Work");
    await connect("me@home.example");
    mailbox("me@work.example", [
      {
        id: "w2",
        threadId: "tw1",
        at: "2026-12-18T10:00:00Z",
        from: "Boss <boss@work.example>",
        subject: "Budget",
      },
      {
        id: "w1",
        threadId: "tw1",
        at: "2026-12-17T10:00:00Z",
        from: "boss@work.example",
        subject: "Budget",
      },
      {
        id: "w3",
        threadId: "tw3",
        at: "2026-12-15T10:00:00Z",
        from: "hr@work.example",
        subject: "Leave",
        labels: ["INBOX", "UNREAD"],
      },
    ]);
    mailbox("me@home.example", [
      {
        id: "h1",
        threadId: "th1",
        at: "2026-12-19T08:30:00Z",
        from: "Mum <mum@home.example>",
        subject: "Sunday lunch",
      },
    ]);

    const result = await run<GmailSearchResult>(gmailSearchTool, { query: "newer_than:7d" });
    expect(result.results.map((r) => [r.account, r.id])).toEqual([
      ["me@home.example", "h1"],
      ["me@work.example", "w2"],
      ["me@work.example", "w3"],
    ]);
    expect(result.results[0]).toMatchObject({
      subject: "Sunday lunch",
      date: "Sat 19 Dec 2026, 08:30",
      snippet: "About Sunday lunch & more",
      unread: false,
    });
    expect(result.results[2]!.unread).toBe(true);

    const onlyWork = await run<GmailSearchResult>(gmailSearchTool, { query: "x", account: "work" });
    expect(new Set(onlyWork.results.map((r) => r.account))).toEqual(new Set(["me@work.example"]));
  });

  it("still answers when one account fails", async () => {
    await connect("me@work.example");
    await connect("me@home.example");
    mailbox("me@home.example", [
      {
        id: "h1",
        threadId: "th1",
        at: "2026-12-19T08:30:00Z",
        from: "mum@home.example",
        subject: "Hi",
      },
    ]);
    google.revoke("me@work.example");
    const result = await run<GmailSearchResult>(gmailSearchTool, { query: "x" });
    expect(result.results).toHaveLength(1);
    expect(result.errors).toEqual([
      { account: "me@work.example", error: expect.stringContaining("Reconnect it in Settings") },
    ]);
  });

  it("reads a thread without the quoted history, listing attachments", async () => {
    await connect("me@home.example");
    google.on("GET", /\/threads\/th1$/, () => ({
      id: "th1",
      messages: [
        {
          id: "m1",
          threadId: "th1",
          internalDate: String(Date.parse("2026-12-18T09:00:00Z")),
          payload: {
            mimeType: "multipart/mixed",
            headers: [
              { name: "From", value: "Mum <mum@home.example>" },
              { name: "To", value: "me@home.example" },
              { name: "Subject", value: "Sunday lunch" },
            ],
            parts: [
              {
                mimeType: "multipart/alternative",
                parts: [
                  {
                    mimeType: "text/plain",
                    body: { data: b64("Lunch at 1?\n\n-- \nMum's phone") },
                  },
                  { mimeType: "text/html", body: { data: b64("<p>Lunch at <b>1</b>?</p>") } },
                ],
              },
              {
                mimeType: "application/pdf",
                filename: "menu.pdf",
                body: { attachmentId: "att-1", size: 2048 },
              },
            ],
          },
        },
        {
          id: "m2",
          threadId: "th1",
          labelIds: ["UNREAD"],
          internalDate: String(Date.parse("2026-12-18T10:00:00Z")),
          payload: {
            mimeType: "text/html",
            headers: [{ name: "From", value: "me@home.example" }],
            body: {
              data: b64(
                "<p>Yes, see you then.</p><p>On Fri, 18 Dec 2026 at 09:00, Mum wrote:</p><blockquote>Lunch at 1?</blockquote>",
              ),
            },
          },
        },
      ],
    }));
    const view = await run<EmailThreadView>(gmailReadThreadTool, { threadId: "th1" });
    expect(view.subject).toBe("Sunday lunch");
    expect(view.messages[0]!.body).toBe("Lunch at 1?");
    expect(view.messages[0]!.attachments).toEqual([
      {
        messageId: "m1",
        attachmentId: "att-1",
        filename: "menu.pdf",
        mimeType: "application/pdf",
        size: 2048,
      },
    ]);
    expect(view.messages[1]!.body).toBe("Yes, see you then.");
    expect(view.messages[1]!.unread).toBe(true);
  });

  it("replies in the thread with the right recipients and threading headers", async () => {
    await connect("me@home.example");
    google.on("GET", /\/threads\/th1$/, () => ({
      id: "th1",
      messages: [
        {
          id: "m1",
          threadId: "th1",
          payload: {
            headers: [
              { name: "From", value: "Mum <mum@home.example>" },
              { name: "To", value: "me@home.example, Dad <dad@home.example>" },
              { name: "Cc", value: "sis@home.example" },
              { name: "Subject", value: "Sunday lunch" },
              { name: "Message-ID", value: "<m1@mail.example>" },
              { name: "References", value: "<m0@mail.example>" },
            ],
          },
        },
      ],
    }));
    let sent: { raw: string; threadId?: string } | undefined;
    google.on("POST", /\/messages\/send$/, (req) => {
      sent = req.json() as typeof sent;
      return { id: "sent-1", threadId: "th1" };
    });

    const result = await run<SentMailResult>(gmailReplyTool, {
      threadId: "th1",
      body: "See you at **one**.",
      replyAll: true,
    });
    expect(result).toMatchObject({ id: "sent-1", threadId: "th1", subject: "Re: Sunday lunch" });
    expect(sent?.threadId).toBe("th1");
    const mail = await simpleParser(Buffer.from(sent!.raw, "base64url"));
    expect(mail.inReplyTo).toBe("<m1@mail.example>");
    expect(mail.references).toEqual(["<m0@mail.example>", "<m1@mail.example>"]);
    expect(mail.subject).toBe("Re: Sunday lunch");
    const addresses = (field: typeof mail.to) =>
      field && "value" in field ? field.value.map((a) => a.address) : [];
    expect(addresses(mail.to)).toEqual(["mum@home.example"]);
    expect(addresses(mail.cc)).toEqual(["dad@home.example", "sis@home.example"]);
    expect(mail.html).toContain("<strong>one</strong>");
  });

  it("needs approval to send, reply and change mail, but not to draft", async () => {
    const asks = gmailSendTool.requireApproval as unknown as (input: object) => Promise<boolean>;
    expect(await asks({ to: "sam@example.com", subject: "x", body: "y" })).toBe(true);
    expect(gmailReplyTool.requireApproval).toBe(true);
    expect(gmailModifyTool.requireApproval).toBe(true);
    expect(gmailCreateDraftTool.requireApproval).toBeFalsy();
    expect(gmailSearchTool.requireApproval).toBeFalsy();
  });

  it("drafts with an uploaded file attached, from the chosen account", async () => {
    await connect("me@work.example", "Work");
    await connect("me@home.example");
    const upload = await saveUpload(h.services.db, h.services.config.dataDir, {
      name: "notes.txt",
      mime: "text/plain",
      data: Buffer.from("Agenda: budget"),
    });
    let draft: { message: { raw: string } } | undefined;
    google.on("POST", /\/drafts$/, (req) => {
      expect(req.email).toBe("me@work.example");
      draft = req.json() as typeof draft;
      return { id: "d1", message: { id: "m9", threadId: "t9" } };
    });
    const result = await run<SentMailResult>(gmailCreateDraftTool, {
      to: "sam@example.com, kim@example.com",
      subject: "Agenda",
      body: "Attached.",
      attachmentIds: [upload.id],
      account: "Work",
    });
    expect(result).toMatchObject({
      draftId: "d1",
      account: "me@work.example",
      attachments: ["notes.txt"],
    });
    const mail = await simpleParser(Buffer.from(draft!.message.raw, "base64url"));
    expect(mail.from?.value[0]).toMatchObject({
      name: "Alex at Work",
      address: "me@work.example",
    });
    expect(mail.attachments[0]!.content.toString()).toBe("Agenda: budget");
  });

  it("explains an unknown upload and a missing recipient instead of throwing", async () => {
    await connect("me@home.example");
    const missing = await run<SentMailResult>(gmailSendTool, {
      to: "sam@example.com",
      subject: "x",
      body: "y",
      attachmentIds: ["upl_nothinghere123"],
    });
    expect(missing.error).toContain("no uploaded file");
    const bad = await run<SentMailResult>(gmailSendTool, {
      to: "sam at example",
      subject: "x",
      body: "y",
    });
    expect(bad.error).toContain("isn't an email address");
  });

  it("brings an attachment into the chat as an upload", async () => {
    await connect("me@home.example");
    google.on("GET", /\/messages\/m1$/, () => ({
      id: "m1",
      threadId: "t1",
      payload: {
        parts: [
          {
            mimeType: "text/plain",
            filename: "list.txt",
            body: { attachmentId: "fresh-id", size: 11 },
          },
        ],
      },
    }));
    google.on("GET", /\/messages\/m1\/attachments\/fresh-id$/, () => ({
      data: b64("milk, bread"),
    }));
    const result = await run<{ upload: UploadRecord }>(gmailGetAttachmentTool, {
      messageId: "m1",
      attachmentId: "stale-id",
      filename: "list.txt",
    });
    expect(result.upload).toMatchObject({ name: "list.txt", kind: "document", size: 11 });
  });

  it("archives and labels by name, creating a label that doesn't exist", async () => {
    await connect("me@home.example");
    google.on("GET", /\/labels$/, () => ({ labels: [{ id: "Label_7", name: "Receipts" }] }));
    google.on("POST", /\/labels$/, () => ({ id: "Label_9", name: "Travel" }));
    let change: Record<string, unknown> | undefined;
    google.on("POST", /\/messages\/batchModify$/, (req) => {
      change = req.json() as Record<string, unknown>;
      return new Response(null, { status: 204 });
    });
    const result = await run<{ summary: string }>(gmailModifyTool, {
      messageIds: ["a", "b"],
      archive: true,
      markRead: true,
      addLabels: ["receipts", "Travel"],
    });
    expect(change).toEqual({
      ids: ["a", "b"],
      addLabelIds: ["Label_7", "Label_9"],
      removeLabelIds: ["INBOX", "UNREAD"],
    });
    expect(result.summary).toBe("2 emails archived, marked read, labelled receipts, Travel.");
  });

  it("offers Gmail tools only once an account is connected", async () => {
    const context = {
      threadId: "t",
      modelId: "fake",
      think: false,
      toolsets: ["gmail" as const],
      timezone: "UTC",
      now: new Date(),
    };
    expect(Object.keys(await buildTools(context))).not.toContain("gmail_search");
    await connect("me@home.example");
    expect(Object.keys(await buildTools(context))).toEqual(
      expect.arrayContaining(["gmail_search", "gmail_send", "gmail_reply"]),
    );
  });
});
