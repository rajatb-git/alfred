import type { EmailThreadView, GmailSearchResult, ICloudState } from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { makeRequestContext } from "../agent/context";
import { bodyText } from "../google/gmail/format";
import { unreadMail } from "../google/gmail/new-mail";
import { gmailReadThreadTool, gmailSearchTool, gmailSendTool } from "../google/gmail/tools";
import { setPushSend } from "../push/push";
import { pushRoutes } from "../push/routes";
import { createFakeImap, type FakeMail } from "../testing/fake-imap";
import { createHarness, json } from "../testing/harness";
import { listMail, setImap } from "./imap";
import { iCloudRoutes } from "./routes";

const MAIL: FakeMail[] = [
  { from: "Ana <ana@example.com>", subject: "Dinner?", text: "Friday at 7?", daysAgo: 3, id: "a" },
  {
    box: "Sent Messages",
    from: "alex@icloud.com",
    to: "Ana <ana@example.com>",
    subject: "Re: Dinner?",
    text: "Yes!",
    daysAgo: 2,
    inReplyTo: "a",
    isRead: true,
  },
  {
    from: "Power <no-reply@power.example>",
    subject: "Your bill is ready",
    text: "Due: $42",
    daysAgo: 1,
  },
  { box: "Junk", from: "Spam <s@x.example>", subject: "Your bill", text: "Pay now", daysAgo: 1 },
];

afterEach(() => {
  setImap(null);
  setPushSend(null);
});

async function setup() {
  const fake = createFakeImap(MAIL.map((mail) => ({ ...mail })));
  setImap(fake.connect);
  const h = await createHarness({ routes: [iCloudRoutes, pushRoutes] });
  const save = async (password = "good-pass-word") => {
    const body = { email: "alex@icloud.com", password };
    const res = await h.request("/api/icloud", { ...json(body), method: "PUT" });
    return (await res.json()) as ICloudState & { error?: string };
  };
  const run = <T>(tool: { execute?: unknown }, input: object) => {
    const requestContext = makeRequestContext({
      threadId: "t",
      modelId: "m",
      think: false,
      toolsets: ["gmail"],
      timezone: "UTC",
      now: new Date(),
    });
    return (tool.execute as (i: object, c: object) => Promise<T>)(input, { requestContext });
  };
  return { h, db: h.services.db, fake, save, run };
}

describe("iCloud Mail", () => {
  it("is saved once the password works, which is kept sealed", async () => {
    const { db, save } = await setup();
    expect((await save("my-apple-password")).error).toMatch(/app-specific password/);
    // Pasted with the spaces Apple's page can add.
    expect(await save(" good-pass-word ")).toEqual({
      email: "alex@icloud.com",
      needsSignIn: false,
    });
    const saved = await db.execute("SELECT value FROM settings WHERE key = 'icloud'");
    expect(String(saved.rows[0]!.value)).not.toContain("good-pass-word");
  });

  it("is searched and read like Gmail, a conversation with what was sent in it", async () => {
    const { save, run } = await setup();
    await save();
    const { results } = await run<GmailSearchResult>(gmailSearchTool, { query: "is:unread" });
    expect(results.map((r) => [r.account, r.subject])).toEqual([
      ["alex@icloud.com", "Your bill is ready"],
      ["alex@icloud.com", "Dinner?"],
    ]);
    const thread = await run<EmailThreadView>(gmailReadThreadTool, {
      threadId: results[1]!.threadId,
      account: "icloud",
    });
    expect(thread.messages.map((m) => m.body)).toEqual(["Friday at 7?", "Yes!"]);
  });

  it("goes to whatever reads billing emails, without the junk", async () => {
    const { db, save } = await setup();
    await save();
    const { mail, problems } = await unreadMail(db, "bill_emails", "newer_than:9d subject:bill");
    expect(problems).toEqual([]);
    expect(mail.map(({ message }) => bodyText(message))).toEqual(["Due: $42"]);
  });

  it("is never written from, nor swapped for Gmail without a word", async () => {
    const { save, run } = await setup();
    await save();
    const sent = await run<{ error?: string }>(gmailSendTool, {
      to: "ana@example.com",
      subject: "Hi",
      body: "Hello",
      account: "alex@icloud.com",
    });
    expect(sent.error).toMatch(/can only read iCloud Mail/);
  });

  it("says once when Apple stops taking the password", async () => {
    const { h, db, fake, save } = await setup();
    const pushed: string[] = [];
    setPushSend((async (_sub: unknown, payload: string) => {
      pushed.push(JSON.parse(payload).title);
      return { statusCode: 201, body: "", headers: {} };
    }) as never);
    const keys = { p256dh: "k", auth: "a" };
    await h.request(
      "/api/push/subscriptions",
      json({ endpoint: "https://push.example.com/1", keys }),
    );
    await save();
    fake.state.password = "revoked";
    await expect(listMail(db)).rejects.toThrow(/turned the password down/);
    await expect(listMail(db)).rejects.toThrow();
    expect(pushed).toEqual(["iCloud Mail needs a new password"]);
    expect(await (await h.request("/api/icloud")).json()).toMatchObject({ needsSignIn: true });
  });
});
