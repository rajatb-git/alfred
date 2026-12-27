import type { Misread, MisreadKind } from "@alfred/shared";
import { all, type Db, one, run } from "../../db/client";
import { newId } from "../../lib/ids";
import { services } from "../../services";
import { bodyText, type GmailMessage, header } from "./format";

/** As it's kept: also the start of the email, and what it was about in Alfred's lists. */
export type SavedMisread = Misread & { text: string; recordId: string };

const MOST_LESSONS = 6;
const TEXT_CHARS = 300;
/** "a bill", for telling the model what an email isn't. */
const NAMES: Record<MisreadKind, string> = {
  bill: "a bill or a subscription",
  return: "about something the owner can return",
  tax: "about a tax form that was made for the owner",
  reply: "waiting for an answer",
};

/** The newest first. */
export async function listMisreads(db: Db, kind?: MisreadKind): Promise<SavedMisread[]> {
  const rows = await all<{ misread: string }>(
    db,
    "SELECT misread FROM misreads ORDER BY rowid DESC",
  );
  return rows
    .map(({ misread }) => JSON.parse(misread) as SavedMisread)
    .filter((misread) => !kind || misread.kind === kind);
}

export async function keepMisread(
  db: Db,
  message: GmailMessage,
  about: Pick<SavedMisread, "kind" | "got" | "why" | "recordId">,
): Promise<SavedMisread> {
  const misread: SavedMisread = {
    id: newId("mis", 8),
    ...about,
    from: header(message, "From"),
    subject: header(message, "Subject"),
    text: bodyText(message).replace(/\s+/g, " ").slice(0, TEXT_CHARS),
  };
  await run(db, "INSERT INTO misreads (id, misread) VALUES (?, ?)", [
    misread.id,
    JSON.stringify(misread),
  ]);
  return misread;
}

/** Forgets one. Gives it back, so that what it took off a list can be put back. */
export async function forgetMisread(db: Db, id: string): Promise<SavedMisread | undefined> {
  const row = await one<{ misread: string }>(db, "SELECT misread FROM misreads WHERE id = ?", [id]);
  await run(db, "DELETE FROM misreads WHERE id = ?", [id]);
  return row && JSON.parse(row.misread);
}

/** The same kind of email: one sender, and a subject that only differs in its numbers. */
const shapeOf = (from: string, subject: string) =>
  `${/<([^>]+)>/.exec(from)?.[1] ?? from} ${subject.replace(/\d+/g, "#")}`.toLowerCase();

/** Whether the owner said of an email like this one that it isn't one of these at all. */
export async function isKnownNot(kind: MisreadKind, message: GmailMessage): Promise<boolean> {
  const shape = shapeOf(header(message, "From"), header(message, "Subject"));
  return (await listMisreads(services().db, kind)).some(
    ({ why, from, subject }) => !why && shapeOf(from, subject) === shape,
  );
}

/** What the model is told of its earlier mistakes, after its instructions. */
export async function lessonsFor(kind: MisreadKind): Promise<string> {
  const lessons = (await listMisreads(services().db, kind)).slice(0, MOST_LESSONS);
  if (!lessons.length) return "";
  return `\n\nYou got these emails wrong before. Don't make the same mistakes:\n${lessons
    .map(
      ({ from, subject, text, got, why }) =>
        `- From ${from}, "${subject}": ${text}\n  You read: ${got}\n  The owner says: ${why ?? `it isn't ${NAMES[kind]}.`}`,
    )
    .join("\n")}`;
}
