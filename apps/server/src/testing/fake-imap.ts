import { simpleParser } from "mailparser";
import { type Imap, setImap } from "../icloud/imap";

export type FakeMail = {
  box?: "INBOX" | "Sent Messages" | "Archive" | "Junk";
  from: string;
  to?: string;
  subject: string;
  text: string;
  daysAgo: number;
  id?: string;
  /** The first email of the conversation this belongs to. */
  inReplyTo?: string;
  isRead?: boolean;
  isNewsletter?: boolean;
};

/** A stand-in for iCloud's mail server, that answers what Alfred asks of a real one. */
export function createFakeImap(mails: FakeMail[], password = "good-pass-word") {
  const state = { password };
  const sourceOf = (mail: FakeMail, uid: number) =>
    [
      `From: ${mail.from}`,
      `To: ${mail.to ?? "alex@icloud.com"}`,
      `Subject: ${mail.subject}`,
      `Message-ID: <${mail.id ?? `m${uid}`}@fake>`,
      ...(mail.inReplyTo ? [`References: <${mail.inReplyTo}@fake>`] : []),
      ...(mail.isNewsletter ? ["List-Unsubscribe: <https://example.com/stop>"] : []),
      `Date: ${new Date(Date.now() - mail.daysAgo * 86_400_000).toUTCString()}`,
      "",
      mail.text,
    ].join("\r\n");
  const all = () => mails.map((mail, i) => ({ mail, uid: i + 1, source: sourceOf(mail, i + 1) }));

  const connect = (_user: string, pass: string): Imap => {
    let box = "INBOX";
    const inBox = () => all().filter(({ mail }) => (mail.box ?? "INBOX") === box);
    const describe = async ({ mail, uid, source }: ReturnType<typeof all>[number]) => {
      const parsed = await simpleParser(source);
      return {
        uid,
        source: Buffer.from(source),
        flags: new Set(mail.isRead ? ["\\Seen"] : []),
        internalDate: parsed.date,
        headers: Buffer.from(mail.inReplyTo ? `References: <${mail.inReplyTo}@fake>\r\n` : "\r\n"),
        envelope: {
          messageId: parsed.messageId,
          subject: parsed.subject,
          from: parsed.from?.value,
          to: [parsed.to ?? []].flat().flatMap(({ value }) => value),
        },
      };
    };
    const imap = {
      connect: async () => {
        if (pass !== state.password) {
          throw Object.assign(new Error("Command failed"), { authenticationFailed: true });
        }
      },
      close: () => {},
      on: () => imap,
      list: async () => [
        { path: "INBOX" },
        { path: "Sent Messages", specialUse: "\\Sent" },
        { path: "Archive", specialUse: "\\Archive" },
        { path: "Junk", specialUse: "\\Junk" },
      ],
      getMailboxLock: async (path: string) => {
        box = path;
        return { path, release: () => {} };
      },
      search: async (what: { seen?: boolean; flagged?: boolean; text?: string }) =>
        inBox()
          .filter(({ mail, source }) => {
            if (what.seen === false && mail.isRead) return false;
            if (what.flagged) return false;
            return !what.text || source.toLowerCase().includes(what.text.toLowerCase());
          })
          .map(({ uid }) => uid),
      fetchAll: async (uids: number[]) =>
        Promise.all(
          inBox()
            .filter(({ uid }) => uids.includes(uid))
            .map(describe),
        ),
      fetchOne: async (uid: string) => {
        const found = inBox().find((item) => String(item.uid) === uid);
        return found ? describe(found) : false;
      },
    };
    return imap as unknown as Imap;
  };
  return { connect, state, mails };
}

/** Fake mode's iCloud. Its password is "good-pass-word". */
export function installFakeICloud(): void {
  const mails: FakeMail[] = [
    {
      from: "Priya Nair <priya@example.com>",
      subject: "Saturday's hike",
      text: "Can you bring the big water bottle, and what time should we leave?",
      daysAgo: 3,
      id: "hike",
    },
  ];
  setImap(createFakeImap(mails).connect);
}
