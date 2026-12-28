import type { WaitingReply } from "@alfred/shared";
import { z } from "zod";
import { inDays } from "../bills/store";
import { all, type Db, one, run } from "../db/client";
import { googleErrorMessage } from "../google/client";
import {
  bodyText,
  type GmailMessage,
  type GmailThread,
  header,
  timestampOf,
  withoutQuotes,
} from "../google/gmail/format";
import { lessonsFor, withCorrection } from "../google/gmail/misread";
import { askForJson } from "../google/gmail/new-mail";
import { GMAIL } from "../google/gmail/tools";
import type { SavedWatch } from "../google/gmail/watch";
import { allMailClients } from "../icloud/client";
import { DAY_MS, isoDate, localParts } from "../lib/zoned-time";

/** Older than this, a question has mostly been settled some other way. */
const LOOK_BACK_DAYS = 21;
/** Someone who hasn't answered the owner gets a few days before it's worth a mention. */
const GRACE_DAYS = 3;
const BODY_CHARS = 3000;

const QUERY = `newer_than:${LOOK_BACK_DAYS}d -in:chats -category:promotions -category:social -category:updates -category:forums`;

const SYSTEM = `You read the end of an email conversation, all by one writer, and say whether it needs an answer.
Answer with one JSON object and nothing else:
{"what": "...", "needsAnswer": true}
- what is the question or the request itself, in at most 12 words, such as "Are you free on Friday at 7?" or "Send the signed form by Tuesday". Use only what the email says.
- needsAnswer is true when the writer asks the reader a question, or asks them to do, send, choose or confirm something. It's false for thanks, news, a plain answer, a goodbye, a receipt, an advert, or anything sent by a machine.`;

const answerSchema = z.object({
  needsAnswer: z.boolean(),
  what: z.string().trim().min(1).max(160).nullish(),
});

const MACHINE =
  /\b(no-?reply|do-?not-?reply|notifications?|alerts?|mailer(-daemon)?|postmaster|newsletter|receipts?|automated|updates?)\b[\w.+-]*@/i;
const addressOf = (person: string) => (/<([^>]+)>/.exec(person)?.[1] ?? person).toLowerCase();

/** Who hasn't answered the end of a conversation, and what was asked there. */
export async function readEnd(
  messages: GmailMessage[],
  mine: string[],
): Promise<Pick<WaitingReply, "on" | "person" | "what"> | undefined> {
  const byOwner = (message: GmailMessage) =>
    mine.includes(addressOf(header(message, "From"))) ||
    Boolean(message.labelIds?.includes("SENT"));
  const message = messages.at(-1)!;
  const from = header(message, "From");
  const to = header(message, "To");
  const isMine = byOwner(message);
  // Mail to a list, from a machine, or that the owner only got a copy of, waits for nobody.
  if (!isMine) {
    const isList = ["List-Unsubscribe", "List-Id", "Auto-Submitted"].some((name) => {
      const value = header(message, name);
      return value && value !== "no";
    });
    if (isList || MACHINE.test(from)) return undefined;
    if (!mine.some((address) => to.toLowerCase().includes(address))) return undefined;
  } else if (!to || MACHINE.test(to) || mine.some((address) => addressOf(to) === address)) {
    return undefined;
  }
  // They may have asked in one email and added something in the next.
  const answered = messages.findLastIndex((earlier) => byOwner(earlier) !== isMine);
  const body = messages
    .slice(answered + 1)
    .slice(-3)
    .map((part) => withoutQuotes(bodyText(part)).replace(/https?:\/\/\S+/g, ""))
    .join("\n\n");
  const email = `From: ${from}\nTo: ${to}\nSubject: ${header(message, "Subject")}\n\n${body.slice(-BODY_CHARS)}`;
  const answer = answerSchema.safeParse(
    await askForJson(
      await withCorrection("reply", message, email),
      `${SYSTEM}${await lessonsFor("reply")}`,
    ),
  );
  if (!answer.success || !answer.data.what) return undefined;
  // Small models write down the question, and then say that it needs no answer.
  if (!answer.data.needsAnswer && !answer.data.what.endsWith("?")) return undefined;
  return {
    on: isMine ? "them" : "me",
    person: isMine ? to : from,
    what: answer.data.what,
  };
}

export async function lookForReplies(db: Db, _watch: SavedWatch): Promise<string[]> {
  const clients = await allMailClients();
  const mine = clients.map((client) => client.account.email.toLowerCase());
  const problems: string[] = [];
  for (const client of clients) {
    const account = client.account.email;
    try {
      const { messages = [] } = await client.request<{
        messages?: { id: string; threadId: string }[];
      }>("GET", `${GMAIL}/messages`, { query: { q: QUERY, maxResults: 300 } });
      // They come newest first, so the first of a conversation is its last email.
      const threads = new Map<string, string>();
      for (const { id, threadId } of messages)
        if (!threads.has(threadId)) threads.set(threadId, id);
      for (const [threadId, messageId] of threads) {
        const id = `${account} ${threadId}`;
        const known = await one<{ message_id: string }>(
          db,
          "SELECT message_id FROM replies WHERE id = ?",
          [id],
        );
        if (known?.message_id === messageId) continue;
        const thread = await client.request<GmailThread>("GET", `${GMAIL}/threads/${threadId}`, {
          query: { format: "full" },
        });
        // An answer that's still a draft hasn't been sent.
        const isLeftOut = (label: string) => ["DRAFT", "TRASH", "SPAM"].includes(label);
        const sent = (thread.messages ?? []).filter((m) => !m.labelIds?.some(isLeftOut));
        const last = sent.at(-1);
        const found = last ? await readEnd(sent, mine) : undefined;
        const at = last ? timestampOf(last) : new Date().toISOString();
        const waiting = found && {
          ...found,
          id,
          subject: header(last!, "Subject") || "(no subject)",
          at,
          account,
          threadId,
        };
        await run(
          db,
          "INSERT OR REPLACE INTO replies (id, message_id, at, waiting) VALUES (?, ?, ?, ?)",
          [id, messageId, at, waiting ? JSON.stringify(waiting) : null],
        );
      }
    } catch (error) {
      // The other accounts can still be read.
      problems.push(`${account}: ${googleErrorMessage(error)}`);
    }
  }
  const oldest = new Date(Date.now() - (LOOK_BACK_DAYS + 7) * DAY_MS).toISOString();
  await run(db, "DELETE FROM replies WHERE at < ?", [oldest]);
  return problems;
}

/** Who the owner hasn't answered, then who hasn't answered them, the longest wait first. */
export async function listWaiting(db: Db, timezone: string): Promise<WaitingReply[]> {
  const oldest = new Date(Date.now() - LOOK_BACK_DAYS * DAY_MS).toISOString();
  const rows = await all<{ waiting: string }>(
    db,
    "SELECT waiting FROM replies WHERE waiting IS NOT NULL AND at >= ? ORDER BY at",
    [oldest],
  );
  const today = isoDate(localParts(Date.now(), timezone));
  return (
    rows
      .map(({ waiting }) => JSON.parse(waiting) as WaitingReply & { isHidden?: boolean })
      // The owner said that it's wrong, which can be undone.
      .filter(({ isHidden }) => !isHidden)
      .filter((w) => w.on === "me" || Date.parse(w.at) < Date.now() - GRACE_DAYS * DAY_MS)
      .map((w) => {
        const name = w.person.replace(/<.*?>/g, "").replace(/"/g, "").trim() || addressOf(w.person);
        const when = inDays(isoDate(localParts(Date.parse(w.at), timezone)), today);
        const says =
          w.on === "me"
            ? `${name} wrote ${when}: ${w.what}`
            : `${name} hasn't answered what you wrote ${when}: ${w.what}`;
        return { ...w, says };
      })
      .sort((a, b) => a.on.localeCompare(b.on))
  );
}

/** Leaves a conversation out until it has a new email. */
export async function dismissReply(db: Db, id: string): Promise<boolean> {
  return (await run(db, "UPDATE replies SET waiting = NULL WHERE id = ?", [id])) > 0;
}
