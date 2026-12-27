import type { Db } from "../db/client";
import {
  allGoogleClients,
  type GoogleClient,
  getGoogleClient,
  type RequestOptions,
} from "../google/client";
import { services } from "../services";
import {
  ICloudError,
  idsWith,
  isICloud,
  type Listed,
  listMail,
  readFile,
  readMail,
  savedICloud,
  slim,
} from "./imap";

/** What Alfred's mail readers need of an account, whether it's Gmail or iCloud. */
export type MailClient = {
  account: { email: string; name?: string | null };
  request: GoogleClient["request"];
};

const DAY_MS = 86_400_000;
const UNITS: Record<string, number> = { d: 1, w: 7, m: 30, y: 365 };

/**
 * Whether an email fits a Gmail search, for the parts of one that Alfred uses. Gmail's own
 * categories mean nothing to iCloud, so nothing is in one.
 */
export async function matcher(
  db: Db,
  mail: Listed[],
  query: string,
): Promise<(item: Listed) => boolean> {
  type Test = (item: Listed) => boolean;
  const within = (text: string, wanted: string) => text.toLowerCase().includes(wanted);
  const day = (text: string) => Date.parse(text.replace(/\//g, "-"));

  async function termOf(token: string): Promise<Test> {
    if (token.startsWith("-") && token.length > 1) {
      const test = await termOf(token.slice(1));
      return (item) => !test(item);
    }
    if (/^[({]/.test(token)) {
      const inner = token.slice(1, -1);
      return matcher(db, mail, token.startsWith("{") ? tokensOf(inner).join(" OR ") : inner);
    }
    const [, op = "", rest = ""] = /^(?:(\w+):)?([\s\S]*)$/.exec(token) ?? [];
    const value = rest.replace(/^["(]|[")]$/g, "").toLowerCase();
    const age = /^(\d+)([dwmy])$/.exec(value);
    const since = age ? Date.now() - Number(age[1]) * UNITS[age[2]!]! * DAY_MS : Number.NaN;
    switch (op.toLowerCase()) {
      case "newer_than":
        return (item) => !(item.at < since);
      case "older_than":
        return (item) => !(item.at > since);
      case "after":
        return (item) => !(item.at < day(value));
      case "before":
        return (item) => !(item.at >= day(value));
      case "from":
        return (item) => within(item.from, value);
      case "to":
        return (item) => within(item.to, value);
      case "subject":
        return (item) => within(item.subject, value);
      case "in":
      case "label":
        return (item) => value === "anywhere" || item.kind.toLowerCase() === value;
      case "has":
        return (item) => value !== "attachment" || item.hasFiles;
      case "is": {
        if (value !== "unread" && value !== "read" && value !== "starred") return () => false;
        const ids = await idsWith(
          db,
          mail,
          value === "starred" ? { flagged: true } : { seen: false },
        );
        return (item) => ids.has(item.id) !== (value === "read");
      }
      case "category":
        return () => false;
    }
    // Words are looked for inside the emails too, which only iCloud can do.
    const wanted = token.replace(/"/g, "").toLowerCase();
    const ids = await idsWith(db, mail, { text: wanted });
    return (item) => ids.has(item.id) || within(`${item.from} ${item.to} ${item.subject}`, wanted);
  }

  // Every part has to fit; the ones around an OR are choices.
  const parts: Test[][] = [];
  let isOr = false;
  for (const token of tokensOf(query)) {
    if (token === "OR") isOr = true;
    else if (token !== "AND") {
      const test = await termOf(token);
      if (isOr && parts.length) parts.at(-1)!.push(test);
      else parts.push([test]);
      isOr = false;
    }
  }
  return (item) => parts.every((choices) => choices.some((test) => test(item)));
}

const tokensOf = (query: string) =>
  query.match(/-?\{[^}]*\}|-?\([^)]*\)|-?\w+:\([^)]*\)|-?(?:\w+:)?"[^"]*"|\S+/g) ?? [];

/**
 * Answers the few addresses of Gmail's that read mail, from iCloud, so everything in Alfred that
 * reads email reads both the same way. It can't send or change anything.
 */
export function iCloudClient(db: Db, email: string): MailClient {
  const request = async (method: string, url: string, { query = {} }: RequestOptions = {}) => {
    const path = new URL(url).pathname.replace(/^.*\/users\/me\//, "");
    const [what, id, , file] = path.split("/");
    if (method !== "GET") {
      throw new ICloudError("Alfred can only read iCloud Mail, not send from it or change it.");
    }
    const mail = await listMail(db);
    if (what === "messages" && !id) {
      const fits = await matcher(db, mail, String(query.q ?? ""));
      const from = Number(query.pageToken ?? 0);
      const all = mail.filter(fits);
      const until = from + Number(query.maxResults ?? 100);
      return {
        messages: all.slice(from, until).map((item) => ({ id: item.id, threadId: item.threadId })),
        ...(until < all.length ? { nextPageToken: String(until) } : {}),
      };
    }
    if (what === "threads" && id) {
      const messages = mail.filter((item) => item.threadId === id).reverse();
      if (!messages.length) throw new ICloudError("That conversation isn't in iCloud any more.");
      const whole = [];
      for (const item of messages) whole.push(await readMail(db, item));
      return { id, messages: whole };
    }
    const item = mail.find((known) => known.id === id);
    if (!item) throw new ICloudError("That email isn't in iCloud any more.");
    if (file) return readFile(db, item, Number(file));
    if (query.format !== "metadata") return readMail(db, item);
    const unread = await idsWith(db, [item], { seen: false });
    return slim(item, new Set(unread.size ? [] : ["\\Seen"]));
  };
  return { account: { email, name: null }, request: request as GoogleClient["request"] };
}

/** Every mailbox that's connected, for what looks through all of them. */
export async function allMailClients(): Promise<MailClient[]> {
  const { db } = services();
  const saved = await savedICloud(db);
  return [...(await allGoogleClients()), ...(saved ? [iCloudClient(db, saved.email)] : [])];
}

/** The mailbox a tool names, to read from. */
export async function getMailClient(account?: string): Promise<MailClient> {
  const { db } = services();
  const saved = await savedICloud(db);
  const isMeant = saved && ((await isICloud(db, account)) || !(await allGoogleClients()).length);
  return isMeant ? iCloudClient(db, saved.email) : getGoogleClient(account);
}
