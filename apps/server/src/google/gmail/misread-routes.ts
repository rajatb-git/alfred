import { MISREAD_KINDS, type Misread } from "@alfred/shared";
import { z } from "zod";
import type { ProtectedRoutes } from "../../app";
import { allBills, getBill, keepBill } from "../../bills/store";
import { type Db, one, run } from "../../db/client";
import { getMailClient } from "../../icloud/client";
import { allReturns, keepReturn } from "../../returns/store";
import { allPapers, keepPaper } from "../../tax/store";
import type { GmailMessage, GmailThread } from "./format";
import { forgetMisread, keepMisread, listMisreads, type SavedMisread } from "./misread";
import { GMAIL } from "./tools";

const reportSchema = z.object({
  kind: z.enum(MISREAD_KINDS),
  id: z.string().min(1).max(500),
  got: z.string().max(500),
});
const whySchema = z.object({ why: z.string().trim().min(1).max(500) });

/** Where each kind is kept, and the emails that were read for it. */
const TABLES = {
  bill: { records: "bills", emails: "bill_emails" },
  return: { records: "returns", emails: "return_emails" },
  tax: { records: "tax_papers", emails: "tax_emails" },
};
const GONE = "That isn't on the list any more.";

type Source = { account?: string; threadId?: string };

async function sourceOf(db: Db, kind: Misread["kind"], id: string): Promise<Source | undefined> {
  if (kind === "bill") return getBill(db, id);
  if (kind === "return") return (await allReturns(db)).find((item) => item.id === id);
  if (kind === "tax") return (await allPapers(db)).find((paper) => paper.id === id);
  const row = await one<{ waiting: string | null }>(
    db,
    "SELECT waiting FROM replies WHERE id = ?",
    [id],
  );
  return row?.waiting ? JSON.parse(row.waiting) : undefined;
}

/** The emails of the conversation that something was read in. */
async function emailsOf({ account, threadId }: Source): Promise<GmailMessage[]> {
  const client = await getMailClient(account);
  const thread = await client.request<GmailThread>("GET", `${GMAIL}/threads/${threadId}`, {
    query: { format: "full" },
  });
  return thread.messages ?? [];
}

/** Takes something off its list, or puts it back. */
async function setHidden(db: Db, { kind, recordId }: SavedMisread, isHidden: boolean) {
  if (kind === "bill") {
    const bill = await getBill(db, recordId);
    if (bill) await keepBill(db, { ...bill, hidden: isHidden });
  } else if (kind === "return") {
    const item = (await allReturns(db)).find(({ id }) => id === recordId);
    if (item) await keepReturn(db, { ...item, isDone: isHidden });
  } else if (kind === "tax") {
    const paper = (await allPapers(db)).find(({ id }) => id === recordId);
    if (paper) await keepPaper(db, { ...paper, isHidden });
  } else {
    const waiting = await sourceOf(db, kind, recordId);
    if (!waiting) return;
    await run(db, "UPDATE replies SET waiting = ? WHERE id = ?", [
      JSON.stringify({ ...waiting, isHidden }),
      recordId,
    ]);
  }
}

/** Has the next look read the emails again that something came from. */
async function readAgain(db: Db, { kind, recordId }: SavedMisread, account: string, ids: string[]) {
  if (kind === "reply") {
    await run(db, "UPDATE replies SET message_id = '', waiting = NULL WHERE id = ?", [recordId]);
    return;
  }
  const { records, emails } = TABLES[kind];
  await run(db, `DELETE FROM ${records} WHERE id = ?`, [recordId]);
  for (const id of ids) await run(db, `DELETE FROM ${emails} WHERE id = ?`, [`${account} ${id}`]);
}

const shown = ({ text: _, recordId: __, ...misread }: SavedMisread): Misread => misread;

/** "That's wrong", for what Alfred read in an email. */
export const misreadRoutes: ProtectedRoutes = (app, s) => {
  const list = async () => (await listMisreads(s.db)).map(shown);
  const couldNotOpen = (error: unknown) =>
    `The email couldn't be opened, so nothing changed. ${(error as Error).message}`;

  app.get("/api/misreads", async (c) => c.json(await list()));

  // Takes it off its list, and remembers the email.
  app.post("/api/misreads", async (c) => {
    const parsed = reportSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Say what's wrong." }, 400);
    const { kind, id, got } = parsed.data;
    const source = await sourceOf(s.db, kind, id);
    if (!source?.threadId) return c.json({ error: GONE }, 404);
    let last: GmailMessage | undefined;
    try {
      last = (await emailsOf(source)).at(-1);
    } catch (error) {
      return c.json({ error: couldNotOpen(error) }, 502);
    }
    if (!last) return c.json({ error: "Its email isn't in your mailbox any more." }, 404);
    await setHidden(s.db, await keepMisread(s.db, last, { kind, got, recordId: id }), true);
    return c.json(await list());
  });

  // Only part of it was wrong: it's read again, knowing what.
  app.patch("/api/misreads/:id", async (c) => {
    const parsed = whySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Say what's wrong with it." }, 400);
    const misread = (await listMisreads(s.db)).find(({ id }) => id === c.req.param("id"));
    const source = misread && (await sourceOf(s.db, misread.kind, misread.recordId));
    if (!misread || !source?.threadId) return c.json({ error: GONE }, 404);
    const ids: string[] = [];
    try {
      ids.push(...(await emailsOf(source)).map(({ id }) => id));
      // A bill is put together from all its emails. A sender with more bills would mix them up.
      const bill = misread.kind === "bill" ? await getBill(s.db, misread.recordId) : undefined;
      const others = (await allBills(s.db)).filter(({ id }) => id !== bill?.id);
      if (bill && !others.some(({ sender }) => sender === bill.sender)) {
        const client = await getMailClient(bill.account);
        const found = await client.request<{ messages?: { id: string }[] }>(
          "GET",
          `${GMAIL}/messages`,
          { query: { q: `from:${bill.sender} newer_than:400d`, maxResults: 100 } },
        );
        ids.push(...(found.messages ?? []).map(({ id }) => id));
      }
    } catch (error) {
      return c.json({ error: couldNotOpen(error) }, 502);
    }
    await run(s.db, "UPDATE misreads SET misread = ? WHERE id = ?", [
      JSON.stringify({ ...misread, why: parsed.data.why }),
      misread.id,
    ]);
    await readAgain(s.db, misread, source.account!, ids);
    return c.json(await list());
  });

  // Forgets it, and puts back what it took off a list.
  app.delete("/api/misreads/:id", async (c) => {
    const misread = await forgetMisread(s.db, c.req.param("id"));
    if (misread && !misread.why) await setHidden(s.db, misread, false);
    return c.json(await list());
  });
};
