import { createHash } from "node:crypto";
import { ImapFlow } from "imapflow";
import { type AddressObject, type ParsedMail, simpleParser } from "mailparser";
import { seal, unseal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import type { GmailMessage } from "../google/gmail/format";
import { sendPush } from "../push/push";
import { deleteSetting, getSetting, SETTING, setSetting } from "../settings/store";

/** The owner's iCloud address, and a password Apple makes for one app. */
type Saved = { email: string; user: string; password: string; needsSignIn: boolean };

/** What of an IMAP connection is used, so tests can stand in for one. */
export type Imap = Pick<
  ImapFlow,
  "connect" | "list" | "getMailboxLock" | "search" | "fetchAll" | "fetchOne" | "close" | "on"
>;
type Connect = (user: string, pass: string) => Imap;

const toICloud: Connect = (user, pass) =>
  new ImapFlow({
    host: "imap.mail.me.com",
    port: 993,
    secure: true,
    auth: { user, pass },
    logger: false,
    socketTimeout: 60_000,
  });
let connect = toICloud;

/** Lets tests stand in for iCloud. */
export function setImap(next: Connect | null): void {
  connect = next ?? toICloud;
  boxes.clear();
  drop();
}

export class ICloudError extends Error {
  override name = "ICloudError";
}

/** How far back Alfred looks. Bills that come once a year need the longest. */
const LOOK_BACK_MS = 400 * 86_400_000;
/** iCloud allows few connections, so one is kept for a while and shared. */
const IDLE_MS = 60_000;

/** An email as it's listed: enough to search by, and to know its conversation. */
export type Listed = {
  id: string;
  threadId: string;
  uid: number;
  box: string;
  kind: "INBOX" | "SENT" | "ARCHIVE";
  from: string;
  to: string;
  subject: string;
  at: number;
  hasFiles: boolean;
};

let open: { email: string; imap: Imap; timer?: NodeJS.Timeout } | undefined;
/** What's in each mailbox, so only what's new is fetched. Kept while Alfred runs. */
const boxes = new Map<string, { validity: string; mails: Map<number, Listed> }>();
/** Reading twenty emails asks for the list twenty times, so it's kept for a moment. */
const LIST_LASTS_MS = 30_000;
let listing: { at: number; mail: Listed[] } | undefined;

function drop(): void {
  clearTimeout(open?.timer);
  open?.imap.close();
  open = undefined;
  listing = undefined;
}

export const savedICloud = (db: Db) => getSetting<Saved>(db, SETTING.icloud);

/** Whether a tool that names an account means the one at iCloud. */
export async function isICloud(db: Db, account?: string): Promise<boolean> {
  const email = (await savedICloud(db))?.email.toLowerCase();
  const wanted = account?.trim().toLowerCase();
  return Boolean(email && wanted && (wanted === email || /^i?cloud( mail)?$/.test(wanted)));
}

/** Signs in, or says in words why not. */
async function signIn(user: string, password: string): Promise<Imap> {
  const imap = connect(user, password);
  // An error with no one listening would end the whole server.
  imap.on("error", () => drop());
  imap.on("close", () => {
    if (open?.imap === imap) open = undefined;
  });
  try {
    await imap.connect();
    return imap;
  } catch (error) {
    if ((error as { authenticationFailed?: boolean }).authenticationFailed) {
      throw new ICloudError(
        "iCloud turned the password down. It needs an app-specific password from account.apple.com, not the one you sign in to Apple with.",
      );
    }
    throw new ICloudError("iCloud Mail couldn't be reached. Try again in a moment.");
  }
}

/** Saves the account once it works. Gives back what's wrong with it, if anything. */
export async function saveICloud(
  db: Db,
  email: string,
  password: string,
): Promise<string | undefined> {
  // Apple shows it in groups with dashes; pasted with spaces it's the same one.
  const plain = password.replace(/\s/g, "");
  let problem: string | undefined;
  // Some accounts only take the part before the @, as Apple's own guide says.
  for (const user of [email, email.split("@")[0]!]) {
    try {
      (await signIn(user, plain)).close();
      drop();
      boxes.clear();
      const saved: Saved = { email, user, password: seal(plain), needsSignIn: false };
      await setSetting(db, SETTING.icloud, saved);
      return undefined;
    } catch (error) {
      problem = (error as Error).message;
    }
  }
  return problem;
}

export async function removeICloud(db: Db): Promise<void> {
  drop();
  boxes.clear();
  await deleteSetting(db, SETTING.icloud);
}

/** The connection, made when it's first needed. */
async function connected(db: Db): Promise<Imap> {
  const saved = await savedICloud(db);
  if (!saved) throw new ICloudError("iCloud Mail isn't connected.");
  if (open?.email !== saved.email) {
    drop();
    try {
      open = { email: saved.email, imap: await signIn(saved.user, unseal(saved.password)) };
      if (saved.needsSignIn) await setSetting(db, SETTING.icloud, { ...saved, needsSignIn: false });
    } catch (error) {
      if (!saved.needsSignIn && /turned the password down/.test((error as Error).message)) {
        await setSetting(db, SETTING.icloud, { ...saved, needsSignIn: true });
        await sendPush(db, {
          title: "iCloud Mail needs a new password",
          body: "I can't read it until you add one, so I may miss bills, flights and packages.",
          url: "/settings/accounts",
          tag: "icloud",
        });
      }
      throw error;
    }
  }
  clearTimeout(open!.timer);
  open!.timer = setTimeout(drop, IDLE_MS);
  open!.timer.unref();
  return open!.imap;
}

const idOf = (text: string) => `ic${createHash("sha256").update(text).digest("hex").slice(0, 20)}`;
type Person = { name?: string; address?: string };
const people = (list: Person[] = []) =>
  list
    .map(({ name, address = "" }) => (name ? `${name} <${address}>` : address))
    .filter(Boolean)
    .join(", ");

type Structure = { disposition?: string; childNodes?: Structure[] };
const hasFiles = (part?: Structure): boolean =>
  part?.disposition === "attachment" || Boolean(part?.childNodes?.some(hasFiles));

/** Every email of the last year and a bit in the inbox, the archive and what was sent. */
export async function listMail(db: Db): Promise<Listed[]> {
  if (listing && listing.at > Date.now() - LIST_LASTS_MS) return listing.mail;
  const imap = await connected(db);
  const found: Listed[] = [];
  for (const { path, specialUse } of await imap.list()) {
    const kind =
      path.toUpperCase() === "INBOX"
        ? "INBOX"
        : specialUse === "\\Sent" || path === "Sent Messages"
          ? "SENT"
          : specialUse === "\\Archive" || path === "Archive"
            ? "ARCHIVE"
            : undefined;
    if (!kind) continue;
    const lock = await imap.getMailboxLock(path);
    try {
      const validity = String(
        (imap as ImapFlow).mailbox &&
          ((imap as ImapFlow).mailbox as { uidValidity?: bigint }).uidValidity,
      );
      const known = boxes.get(path);
      const mails = known?.validity === validity ? known.mails : new Map<number, Listed>();
      const since = new Date(Date.now() - LOOK_BACK_MS);
      const uids = (await imap.search({ since }, { uid: true })) || [];
      const there = new Set(uids);
      for (const uid of mails.keys()) if (!there.has(uid)) mails.delete(uid);
      const fresh = uids.filter((uid) => !mails.has(uid));
      const news = fresh.length
        ? await imap.fetchAll(
            fresh,
            { envelope: true, internalDate: true, bodyStructure: true, headers: ["references"] },
            { uid: true },
          )
        : [];
      for (const { uid, envelope = {}, internalDate, bodyStructure, headers } of news) {
        const { messageId, inReplyTo, from, to, subject = "", date } = envelope;
        const at = new Date(internalDate ?? date ?? 0).getTime();
        const own = messageId ?? `${path} ${validity} ${uid}`;
        // A conversation is known by its first email, which the others all name.
        const first = /<[^>]+>/.exec(headers?.toString() ?? "")?.[0] ?? inReplyTo ?? own;
        mails.set(uid, {
          id: idOf(own),
          threadId: idOf(first),
          uid,
          box: path,
          kind,
          from: people(from),
          to: people(to),
          subject,
          at,
          hasFiles: hasFiles(bodyStructure as Structure | undefined),
        });
      }
      boxes.set(path, { validity, mails });
      found.push(...mails.values());
    } finally {
      lock.release();
    }
  }
  listing = { at: Date.now(), mail: found.sort((a, b) => b.at - a.at) };
  return listing.mail;
}

/** The ids of the emails that are unread, starred, or have some words in them. */
export async function idsWith(
  db: Db,
  mail: Listed[],
  what: { seen: false } | { flagged: true } | { text: string },
): Promise<Set<string>> {
  const imap = await connected(db);
  const ids = new Set<string>();
  for (const box of new Set(mail.map((item) => item.box))) {
    const lock = await imap.getMailboxLock(box);
    try {
      const since = new Date(Date.now() - LOOK_BACK_MS);
      const uids = new Set((await imap.search({ since, ...what }, { uid: true })) || []);
      for (const item of mail) if (item.box === box && uids.has(item.uid)) ids.add(item.id);
    } finally {
      lock.release();
    }
  }
  return ids;
}

/** One whole email, taken apart. */
async function parsed(db: Db, mail: Listed): Promise<{ mail: ParsedMail; flags: Set<string> }> {
  const imap = await connected(db);
  const lock = await imap.getMailboxLock(mail.box);
  try {
    const got = await imap.fetchOne(String(mail.uid), { source: true, flags: true }, { uid: true });
    if (got === false || !got?.source)
      throw new ICloudError("That email isn't in iCloud any more.");
    return { mail: await simpleParser(got.source), flags: got.flags ?? new Set() };
  } finally {
    lock.release();
  }
}

const addresses = (value?: AddressObject | AddressObject[]) =>
  [value ?? []]
    .flat()
    .map(({ text }) => text)
    .join(", ");
const data = (text: string | Buffer) => Buffer.from(text).toString("base64url");

/** An email the way Gmail gives one, which is what Alfred's mail readers take. */
export async function readMail(db: Db, listed: Listed): Promise<GmailMessage> {
  const { mail, flags } = await parsed(db, listed);
  const references = [mail.references ?? []].flat().join(" ");
  const headers = Object.entries({
    From: addresses(mail.from),
    To: addresses(mail.to),
    Cc: addresses(mail.cc),
    "Reply-To": addresses(mail.replyTo),
    Subject: mail.subject ?? "",
    Date: mail.date?.toUTCString() ?? "",
    "Message-ID": mail.messageId ?? "",
    References: references,
    "List-Unsubscribe":
      mail.headers.has("list") || mail.headers.has("list-unsubscribe") ? "yes" : "",
  }).flatMap(([name, value]) => (value ? [{ name, value }] : []));
  return {
    ...slim(listed, flags),
    payload: {
      mimeType: "multipart/mixed",
      headers,
      parts: [
        ...(mail.text ? [{ mimeType: "text/plain", body: { data: data(mail.text) } }] : []),
        ...(mail.html ? [{ mimeType: "text/html", body: { data: data(mail.html) } }] : []),
        ...mail.attachments
          .filter((file) => file.filename)
          .map((file, i) => ({
            mimeType: file.contentType,
            filename: file.filename!,
            body: { attachmentId: String(i), size: file.size },
          })),
      ],
    },
  };
}

/** What's known of an email without fetching it. */
export function slim(mail: Listed, flags: Set<string>): GmailMessage {
  return {
    id: mail.id,
    threadId: mail.threadId,
    internalDate: String(mail.at),
    labelIds: [
      ...(mail.kind === "ARCHIVE" ? [] : [mail.kind]),
      ...(flags.has("\\Seen") ? [] : ["UNREAD"]),
      ...(flags.has("\\Flagged") ? ["STARRED"] : []),
    ],
    payload: {
      headers: [
        { name: "From", value: mail.from },
        { name: "To", value: mail.to },
        { name: "Subject", value: mail.subject },
      ],
    },
  };
}

export async function readFile(db: Db, listed: Listed, index: number): Promise<{ data: string }> {
  const file = (await parsed(db, listed)).mail.attachments.filter(({ filename }) => filename)[
    index
  ];
  if (!file) throw new ICloudError("That email has no such attachment any more.");
  return { data: file.content.toString("base64url") };
}
