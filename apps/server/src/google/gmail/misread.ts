import type { Misread, MisreadKind } from "@alfred/shared";
import { all, type Db, one, run } from "../../db/client";
import { newId } from "../../lib/ids";
import { services } from "../../services";
import { type GmailMessage, header } from "./format";

/** As it's kept: also what it was in Alfred's lists. */
export type SavedMisread = Misread & { recordId: string };

const MOST_LESSONS = 6;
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

const addressOf = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).toLowerCase();

/** The same kind of email: one sender, and a subject that only differs in its numbers. */
const shapeOf = (from: string, subject: string) =>
  `${addressOf(from)} ${subject.replace(/\d+/g, "#").toLowerCase()}`;

/** Whether the owner said of an email like this one that it isn't one of these at all. */
export async function isKnownNot(kind: MisreadKind, message: GmailMessage): Promise<boolean> {
  const shape = shapeOf(header(message, "From"), header(message, "Subject"));
  return (await listMisreads(services().db, kind)).some(
    ({ why, from, subject }) => !why && shapeOf(from, subject) === shape,
  );
}

/**
 * What the model is told of its earlier mistakes, after its instructions. Only the subjects, as
 * small models copy days and amounts from an example into what they're reading.
 */
export async function lessonsFor(kind: MisreadKind): Promise<string> {
  const lessons = (await listMisreads(services().db, kind))
    .filter(({ why }) => !why)
    .slice(0, MOST_LESSONS);
  if (!lessons.length) return "";
  return `\n\nThe owner said that these emails weren't ${NAMES[kind]}. Look twice at others like them:\n${lessons
    .map(({ from, subject }) => `- "${subject.replace(/\d+/g, "#")}" from ${from}`)
    .join("\n")}`;
}

/**
 * An email with what the owner corrected in the last ones from its sender. It's said before and
 * after, as small models don't follow it otherwise.
 */
export async function withCorrection(
  kind: MisreadKind,
  message: GmailMessage,
  email: string,
): Promise<string> {
  const sender = addressOf(header(message, "From"));
  const last = (await listMisreads(services().db, kind)).find(
    ({ why, from }) => why && addressOf(from) === sender,
  );
  if (!last) return email;
  return `The owner's rule for this email: ${last.why}\n\n${email}\n\nRemember the owner's rule: ${last.why}`;
}
