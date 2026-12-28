import { simpleParser } from "mailparser";
import type { Config } from "../config";
import type { GcalAttendee, GcalCalendar, GcalEvent } from "../google/calendar/format";
import { setConsentOverride } from "../google/consent-override";
import type { GmailMessage, GmailPart } from "../google/gmail/format";
import { setGoogleFetch } from "../google/http";
import type { GoogleTask } from "../google/tasks/tools";
import { addDays, isoDate, type LocalDate, localParts, zonedToUtc } from "../lib/zoned-time";
import { createFakeGoogle } from "./fake-google";

/**
 * A pretend owner with a home and a work account, a mailbox and a week of calendar, all
 * relative to today, so fake mode always has something current to show. Changes stick for
 * as long as the server runs.
 */
export const FAKE_IDENTITIES = [
  { email: "alex@fernhill.example", name: "Alex Morgan" },
  { email: "alex@lumen-studio.example", name: "Alex Morgan" },
];
const [HOME, WORK] = FAKE_IDENTITIES.map((i) => i.email) as [string, string];

const b64 = (text: string) => Buffer.from(text).toString("base64url");

type Mail = {
  id: string;
  threadId: string;
  from: string;
  to: string;
  cc?: string;
  subject: string;
  at: number;
  text: string;
  html?: string;
  labels: string[];
  messageId: string;
  references?: string;
  attachments?: { id: string; filename: string; mimeType: string; data: string }[];
};

function toGmail(mail: Mail, format: string | null): GmailMessage {
  const headers = [
    { name: "From", value: mail.from },
    { name: "To", value: mail.to },
    ...(mail.cc ? [{ name: "Cc", value: mail.cc }] : []),
    { name: "Subject", value: mail.subject },
    { name: "Date", value: new Date(mail.at).toUTCString() },
    { name: "Message-ID", value: mail.messageId },
    ...(mail.references ? [{ name: "References", value: mail.references }] : []),
  ];
  const base = {
    id: mail.id,
    threadId: mail.threadId,
    labelIds: mail.labels,
    internalDate: String(mail.at),
    snippet: mail.text.replace(/\s+/g, " ").slice(0, 120),
  };
  const alternative: GmailPart = {
    mimeType: "multipart/alternative",
    parts: [
      { mimeType: "text/plain", body: { data: b64(mail.text), size: mail.text.length } },
      ...(mail.html
        ? [{ mimeType: "text/html", body: { data: b64(mail.html), size: mail.html.length } }]
        : []),
    ],
  };
  const attachments: GmailPart[] = (mail.attachments ?? []).map((a) => ({
    mimeType: a.mimeType,
    filename: a.filename,
    body: { attachmentId: a.id, size: Buffer.from(a.data, "base64url").length },
  }));
  if (format === "metadata") return { ...base, payload: { mimeType: "multipart/mixed", headers } };
  return {
    ...base,
    payload: { mimeType: "multipart/mixed", headers, parts: [alternative, ...attachments] },
  };
}

/** Gmail's search, just well enough: is:, from:, to:, subject:, label:, has:attachment, {} and words. */
function matches(mail: Mail, query: string): boolean {
  const haystack = `${mail.from} ${mail.to} ${mail.subject} ${mail.text}`.toLowerCase();
  // {a b} is any of them.
  const either = /\{([^}]*)\}/.exec(query);
  if (either) {
    const options = either[1]!.match(/(?:[^\s"]+:)?"[^"]*"|\S+/g) ?? [];
    const rest = query.replace(either[0], "");
    return matches(mail, rest) && options.some((option) => matches(mail, option));
  }
  for (const token of query.toLowerCase().match(/(?:[^\s"]+:)?"[^"]*"|\S+/g) ?? []) {
    const [op, ...rest] = token.includes(":") ? token.split(":") : ["", token];
    const value = rest.join(":").replace(/"/g, "");
    if (op === "is") {
      if (value === "unread" && !mail.labels.includes("UNREAD")) return false;
      if (value === "starred" && !mail.labels.includes("STARRED")) return false;
      if (value === "read" && mail.labels.includes("UNREAD")) return false;
    } else if (op === "in" || op === "label") {
      if (!mail.labels.map((l) => l.toLowerCase()).includes(value === "inbox" ? "inbox" : value))
        return false;
    } else if (op === "from") {
      if (!mail.from.toLowerCase().includes(value)) return false;
    } else if (op === "to") {
      if (!mail.to.toLowerCase().includes(value)) return false;
    } else if (op === "subject") {
      if (!mail.subject.toLowerCase().includes(value)) return false;
    } else if (op === "has") {
      if (value === "attachment" && !mail.attachments?.length) return false;
    } else if (!op) {
      if (!haystack.includes(token.replace(/"/g, ""))) return false;
    }
  }
  return !mail.labels.includes("TRASH");
}

export function createFakeGoogleWorld(options: { timeZone?: string; now?: () => number } = {}) {
  const timeZone = options.timeZone ?? "Europe/London";
  const now = options.now ?? Date.now;
  const google = createFakeGoogle();
  const start = now();
  const today: LocalDate = (() => {
    const p = localParts(start, timeZone);
    return { year: p.year, month: p.month, day: p.day };
  })();
  /** A wall-clock time some days from today, in the owner's zone. */
  const at = (days: number, time: string) => {
    const [hour, minute] = time.split(":").map(Number) as [number, number];
    return zonedToUtc({ ...addDays(today, days), hour, minute }, timeZone);
  };
  const ago = (minutes: number) => start - minutes * 60_000;
  const dateIn = (days: number) => isoDate(addDays(today, days));
  let counter = 100;
  const nextId = (prefix: string) => `${prefix}${(counter++).toString(36)}`;

  const mailboxes = new Map<string, Mail[]>([
    [
      HOME,
      [
        {
          id: "m-lunch-1",
          threadId: "t-lunch",
          from: "Mum <mum@fernhill.example>",
          to: HOME,
          subject: "Sunday lunch",
          at: ago(60 * 26),
          text: "Hello love,\n\nAre you and Jo free for lunch on Sunday? Dad's doing the roast. Menu attached so you can tell me what you won't eat.\n\nLove, Mum",
          labels: ["INBOX"],
          messageId: "<lunch-1@fernhill.example>",
          attachments: [
            {
              id: "att-menu",
              filename: "sunday-menu.txt",
              mimeType: "text/plain",
              data: b64("Roast chicken\nRoast potatoes\nCarrots and peas\nApple crumble"),
            },
          ],
        },
        {
          id: "m-lunch-2",
          threadId: "t-lunch",
          from: "Mum <mum@fernhill.example>",
          to: HOME,
          subject: "Re: Sunday lunch",
          at: ago(45),
          text: "Also, could you bring the folding chairs? Your aunt is coming too.\n\nOn Sat, Mum wrote:\n> Are you and Jo free for lunch on Sunday?",
          labels: ["INBOX", "UNREAD"],
          messageId: "<lunch-2@fernhill.example>",
          references: "<lunch-1@fernhill.example>",
        },
        {
          id: "m-boiler",
          threadId: "t-boiler",
          from: "Dev Patel <dev@brightwater-plumbing.example>",
          to: HOME,
          subject: "Quote for your boiler service",
          at: ago(60 * 5),
          text: "Hi Alex,\n\nThanks for having me round. The annual service and the new pressure valve come to £145 all in. I can do Thursday morning or next Tuesday afternoon.\n\nDev\nBrightwater Plumbing",
          html: "<p>Hi Alex,</p><p>Thanks for having me round. The annual service and the new pressure valve come to <b>£145</b> all in. I can do Thursday morning or next Tuesday afternoon.</p><p>Dev<br>Brightwater Plumbing</p>",
          labels: ["INBOX", "UNREAD"],
          messageId: "<boiler@brightwater-plumbing.example>",
        },
        {
          id: "m-parcel",
          threadId: "t-parcel",
          from: "Parcel Post <tracking@parcelpost.example>",
          to: HOME,
          subject: "Your parcel arrives today between 13:00 and 15:00",
          // Its "today" has to be today, just after midnight too.
          at: Math.max(at(0, "00:00"), ago(60 * 3)),
          text: "Your parcel from Ridgeline Outdoor arrives today between 13:00 and 15:00. You don't need to be in: we'll leave it in your safe place.",
          labels: ["INBOX", "CATEGORY_UPDATES"],
          messageId: "<parcel@parcelpost.example>",
        },
        {
          id: "m-mug-ordered",
          threadId: "t-mug",
          from: "Clay & Kiln <orders@clayandkiln.example>",
          to: HOME,
          subject: "Your order is confirmed",
          at: ago(60 * 24 * 3),
          text: "Thank you, Alex. We're packing your two stoneware mugs. Order CK-20418.",
          labels: ["CATEGORY_UPDATES"],
          messageId: "<mug-1@clayandkiln.example>",
        },
        {
          id: "m-mug-delivered",
          threadId: "t-mug",
          from: "Clay & Kiln <orders@clayandkiln.example>",
          to: HOME,
          subject: "Your package was delivered",
          at: ago(60 * 22),
          text: "Your two stoneware mugs were left by the front door. Order CK-20418.",
          labels: ["CATEGORY_UPDATES"],
          messageId: "<mug-2@clayandkiln.example>",
        },
        {
          id: "m-flights",
          threadId: "t-flights",
          from: "Atlantic Air <no-reply@atlanticair.example>",
          to: HOME,
          subject: "Your flight confirmation",
          at: ago(60 * 24 * 5),
          text: `Booking ATL7QX. ${dateIn(20)}: AA 41 London 09:40 to Lisbon 12:25. ${dateIn(25)}: AA 48 Lisbon 18:10 to London 20:50.`,
          labels: ["CATEGORY_UPDATES"],
          messageId: "<flights@atlanticair.example>",
        },
        {
          id: "m-hotel",
          threadId: "t-hotel",
          from: "Casa Azul <stay@casaazul.example>",
          to: HOME,
          subject: "Your reservation at Casa Azul",
          at: ago(60 * 24 * 4),
          text: `Reservation CZ-55018. Check-in ${dateIn(20)} from 15:00, check-out ${dateIn(25)} by 11:00. Rua das Flores 12, Lisbon.`,
          labels: ["CATEGORY_UPDATES"],
          messageId: "<hotel@casaazul.example>",
        },
        {
          id: "m-shed",
          threadId: "t-shed",
          from: "Rosa Bell <rosa@example.com>",
          to: HOME,
          subject: "The garden shed",
          at: ago(60 * 24 * 4),
          text: "Hello Alex,\n\nDo you still want the old shed?\n\nRosa",
          labels: ["INBOX"],
          messageId: "<shed@example.com>",
        },
        {
          id: "m-jacket",
          threadId: "t-jacket",
          from: "Oak & Ember <orders@oakandember.example>",
          to: HOME,
          subject: "Your receipt from Oak & Ember",
          at: ago(60 * 24 * 7),
          text: `Order OE-7731: Waxed jacket, £120.00. You can return it until ${dateIn(2)}.`,
          labels: ["CATEGORY_UPDATES"],
          messageId: "<jacket@oakandember.example>",
        },
        {
          id: "m-tax",
          threadId: "t-tax",
          from: "Harbour Brokerage <no-reply@harbour.example>",
          to: HOME,
          subject: "Your tax form is ready",
          at: ago(60 * 5),
          text: "Your 1099-DIV and 1099-INT can now be downloaded in your account.",
          labels: ["CATEGORY_UPDATES"],
          messageId: "<tax@harbour.example>",
        },
        // A subscription that went up, a bill that's nearly due, and a scam about the first.
        ...[62, 32, 2].map((days) => ({
          id: `m-radio-${days}`,
          threadId: "t-radio",
          from: "Fernhill Radio <billing@mail.fernhillradio.example>",
          to: HOME,
          subject: "Your receipt from Fernhill Radio",
          at: ago(60 * 24 * days),
          text: `Thanks for your payment of £${days === 2 ? "11.99" : "9.99"}.`,
          labels: ["CATEGORY_UPDATES"],
          messageId: `<radio-${days}@fernhillradio.example>`,
        })),
        {
          id: "m-power",
          threadId: "t-power",
          from: "Lakeshore Power <no-reply@lakeshorepower.example>",
          to: HOME,
          subject: "Your bill is ready",
          at: ago(60 * 24 * 6),
          text: `Account ending in 7719. Total amount due: £142.36. Due date: ${dateIn(3)}.`,
          labels: ["CATEGORY_UPDATES"],
          messageId: "<power@lakeshorepower.example>",
        },
        {
          id: "m-scam",
          threadId: "t-scam",
          from: "Fernhill Radio <help@fernhi11-radio.example>",
          to: HOME,
          subject: "Payment failed: act now",
          at: ago(60 * 24),
          text: "We could not process your payment. Click here within 24 hours.",
          labels: ["CATEGORY_UPDATES"],
          messageId: "<scam@fernhi11-radio.example>",
        },
      ],
    ],
    [
      WORK,
      [
        {
          id: "m-budget",
          threadId: "t-budget",
          from: "Sam Okafor <sam@lumen-studio.example>",
          to: WORK,
          cc: "Kim Lee <kim@lumen-studio.example>",
          subject: "Q1 budget draft",
          at: ago(90),
          text: "Hi Alex,\n\nHere's the first pass at the Q1 budget. Travel is up 12% because of the two client workshops; everything else is flat. Could you look before Thursday's check-in?\n\nThanks,\nSam",
          labels: ["INBOX", "UNREAD", "IMPORTANT"],
          messageId: "<budget@lumen-studio.example>",
          attachments: [
            {
              id: "att-budget",
              filename: "q1-budget.csv",
              mimeType: "text/csv",
              data: b64(
                "Line,Q4,Q1\nSalaries,182000,182000\nTravel,9100,10200\nSoftware,6400,6400\n",
              ),
            },
          ],
        },
        {
          id: "m-venue",
          threadId: "t-venue",
          from: "Kim Lee <kim@lumen-studio.example>",
          to: WORK,
          subject: "Offsite venue shortlist",
          at: ago(60 * 20),
          text: "Three places can take all 14 of us in March: the Old Mill (£1,900), Harbour Rooms (£2,300) and Larchwood (£1,650, but no projector). I lean towards the Old Mill.",
          labels: ["INBOX"],
          messageId: "<venue@lumen-studio.example>",
        },
        {
          id: "m-invoice",
          threadId: "t-invoice",
          from: "CloudCo Billing <billing@cloudco.example>",
          to: WORK,
          subject: "Your December invoice is ready",
          at: ago(60 * 30),
          text: "Your invoice for December is £318.40. It will be paid from the card ending 4471 on the 1st.",
          labels: ["INBOX", "CATEGORY_UPDATES"],
          messageId: "<invoice@cloudco.example>",
        },
      ],
    ],
  ]);
  const labels = new Map<string, { id: string; name: string }[]>([
    [HOME, [{ id: "Label_1", name: "Family" }]],
    [
      WORK,
      [
        { id: "Label_2", name: "Finance" },
        { id: "Label_3", name: "Offsite" },
      ],
    ],
  ]);

  const me = (email: string) => ({ email, self: true, responseStatus: "accepted" as const });
  const guest = (
    email: string,
    displayName: string,
    responseStatus: GcalAttendee["responseStatus"] = "accepted",
  ) => ({
    email,
    displayName,
    responseStatus,
  });
  const timed = (
    id: string,
    summary: string,
    day: number,
    from: string,
    to: string,
    extra: Partial<GcalEvent> = {},
  ): GcalEvent => ({
    id,
    status: "confirmed",
    summary,
    htmlLink: `https://calendar.google.com/calendar/event?eid=${id}`,
    start: { dateTime: new Date(at(day, from)).toISOString(), timeZone },
    end: { dateTime: new Date(at(day, to)).toISOString(), timeZone },
    ...extra,
  });
  const calendars = new Map<string, (GcalCalendar & { events: GcalEvent[] })[]>([
    [
      HOME,
      [
        {
          id: HOME,
          summary: HOME,
          primary: true,
          accessRole: "owner",
          selected: true,
          timeZone,
          backgroundColor: "#C9A45C",
          events: [
            timed("e-lunch", "Lunch with Priya", 0, "12:30", "13:30", {
              location: "Fig & Olive, Market St",
            }),
            timed("e-climb", "Climbing", 0, "18:30", "20:00", { location: "The Boulder Barn" }),
            // The Lisbon trip that the mail tells of: a flight at another time, the hotel, and a
            // booking that never came by email.
            timed("e-flight", "Flight AA 41 to Lisbon", 20, "10:15", "13:00"),
            {
              id: "e-hotel",
              status: "confirmed",
              summary: "Casa Azul",
              htmlLink: "https://calendar.google.com/calendar/event?eid=e-hotel",
              start: { date: dateIn(20) },
              end: { date: dateIn(26) },
            },
            timed("e-fado", "Fado night, tickets booked", 22, "20:00", "22:00", {
              location: "Rua do Vigário, Lisbon",
            }),
            timed("e-dentist", "Dentist", 2, "08:30", "09:15", { location: "Riverside Dental" }),
            {
              id: "e-bins",
              status: "confirmed",
              summary: "Bin day",
              start: { date: isoDate(addDays(today, 1)) },
              end: { date: isoDate(addDays(today, 2)) },
              transparency: "transparent",
            },
          ],
        },
      ],
    ],
    [
      WORK,
      [
        {
          id: WORK,
          summary: WORK,
          primary: true,
          accessRole: "owner",
          selected: true,
          timeZone,
          backgroundColor: "#5FB3A1",
          events: [
            timed("e-standup", "Studio standup", 0, "09:30", "09:45", {
              hangoutLink: "https://meet.google.com/kfz-qmro-ytd",
              attendees: [
                me(WORK),
                guest("sam@lumen-studio.example", "Sam Okafor"),
                guest("kim@lumen-studio.example", "Kim Lee"),
              ],
              recurringEventId: "standup",
            }),
            timed("e-review", "Design review: onboarding", 0, "11:00", "12:00", {
              organizer: { email: "kim@lumen-studio.example", displayName: "Kim Lee" },
              attendees: [
                { ...me(WORK), responseStatus: "needsAction" },
                guest("kim@lumen-studio.example", "Kim Lee"),
              ],
              hangoutLink: "https://meet.google.com/pwe-ndja-hho",
            }),
            timed("e-budget", "Budget check-in", 0, "15:00", "15:30", {
              attendees: [me(WORK), guest("sam@lumen-studio.example", "Sam Okafor", "tentative")],
              location: "Room 2",
            }),
            timed("e-workshop", "Client workshop: Northwind", 1, "10:00", "12:30", {
              location: "Northwind offices, 4 Canal Yard",
              attendees: [me(WORK), guest("kim@lumen-studio.example", "Kim Lee")],
            }),
          ],
        },
        {
          id: "holidays@group.v.calendar.google.com",
          summary: "Holidays",
          accessRole: "reader",
          selected: true,
          backgroundColor: "#8E7CC3",
          events: [],
        },
      ],
    ],
  ]);

  const mail = (email?: string) => mailboxes.get(email ?? "") ?? [];
  const calendarFor = (email: string | undefined, id: string) => {
    const list = calendars.get(email ?? "") ?? [];
    return id === "primary" ? list.find((c) => c.primary) : list.find((c) => c.id === id);
  };
  const segment = (url: URL, index: number) =>
    decodeURIComponent(url.pathname.split("/")[index] ?? "");

  // Gmail
  google.on("GET", /\/gmail\/v1\/users\/me\/messages$/, ({ url, email }) => {
    const query = url.searchParams.get("q") ?? "";
    const found = mail(email)
      .filter((m) => matches(m, query))
      .sort((a, b) => b.at - a.at)
      .slice(0, Number(url.searchParams.get("maxResults") ?? 20));
    return { messages: found.map(({ id, threadId }) => ({ id, threadId })) };
  });
  google.on("GET", /\/gmail\/v1\/users\/me\/messages\/[^/]+$/, ({ url, email }) => {
    const found = mail(email).find((m) => m.id === segment(url, 6));
    return found
      ? toGmail(found, url.searchParams.get("format"))
      : google.json(404, { error: { message: "Not found" } });
  });
  google.on("GET", /\/messages\/[^/]+\/attachments\/[^/]+$/, ({ url, email }) => {
    const message = mail(email).find((m) => m.id === segment(url, 6));
    const attachment =
      message?.attachments?.find((a) => a.id === segment(url, 8)) ?? message?.attachments?.[0];
    return attachment
      ? { data: attachment.data }
      : google.json(404, { error: { message: "Not found" } });
  });
  google.on("GET", /\/gmail\/v1\/users\/me\/threads\/[^/]+$/, ({ url, email }) => {
    const threadId = segment(url, 6);
    const messages = mail(email)
      .filter((m) => m.threadId === threadId)
      .sort((a, b) => a.at - b.at);
    if (!messages.length) return google.json(404, { error: { message: "Not found" } });
    return {
      id: threadId,
      messages: messages.map((m) => toGmail(m, url.searchParams.get("format"))),
    };
  });
  const store = async (
    email: string | undefined,
    raw: string,
    threadId: string | undefined,
    extraLabels: string[],
  ) => {
    const parsed = await simpleParser(Buffer.from(raw, "base64url"));
    const id = nextId("m-");
    const record: Mail = {
      id,
      threadId: threadId ?? nextId("t-"),
      from: parsed.from?.text ?? email ?? "",
      to: Array.isArray(parsed.to)
        ? parsed.to.map((t) => t.text).join(", ")
        : (parsed.to?.text ?? ""),
      ...(parsed.cc
        ? {
            cc: Array.isArray(parsed.cc) ? parsed.cc.map((t) => t.text).join(", ") : parsed.cc.text,
          }
        : {}),
      subject: parsed.subject ?? "",
      at: now(),
      text: parsed.text ?? "",
      labels: extraLabels,
      messageId: `<${id}@fake.example>`,
    };
    mail(email).push(record);
    return record;
  };
  google.on("POST", /\/gmail\/v1\/users\/me\/messages\/send$/, async ({ json, email }) => {
    const body = json() as { raw: string; threadId?: string };
    const sent = await store(email, body.raw, body.threadId, ["SENT"]);
    return { id: sent.id, threadId: sent.threadId, labelIds: ["SENT"] };
  });
  google.on("POST", /\/gmail\/v1\/users\/me\/drafts$/, async ({ json, email }) => {
    const body = json() as { message: { raw: string; threadId?: string } };
    const draft = await store(email, body.message.raw, body.message.threadId, ["DRAFT"]);
    return { id: nextId("d-"), message: { id: draft.id, threadId: draft.threadId } };
  });
  google.on("GET", /\/gmail\/v1\/users\/me\/labels$/, ({ email }) => ({
    labels: labels.get(email ?? "") ?? [],
  }));
  google.on("POST", /\/gmail\/v1\/users\/me\/labels$/, ({ json, email }) => {
    const label = { id: nextId("Label_"), name: (json() as { name: string }).name };
    labels.get(email ?? "")?.push(label);
    return label;
  });
  google.on("POST", /\/messages\/batchModify$/, ({ json, email }) => {
    const body = json() as { ids: string[]; addLabelIds?: string[]; removeLabelIds?: string[] };
    for (const message of mail(email).filter((m) => body.ids.includes(m.id))) {
      message.labels = [...new Set([...message.labels, ...(body.addLabelIds ?? [])])].filter(
        (l) => !(body.removeLabelIds ?? []).includes(l),
      );
    }
    return new Response(null, { status: 204 });
  });
  google.on("POST", /\/messages\/[^/]+\/trash$/, ({ url, email }) => {
    const message = mail(email).find((m) => m.id === segment(url, 6));
    if (message) message.labels = ["TRASH"];
    return { id: message?.id };
  });

  // Calendar
  google.on("GET", /\/calendar\/v3\/users\/me\/calendarList$/, ({ email }) => ({
    items: (calendars.get(email ?? "") ?? []).map(({ events: _, ...c }) => c),
  }));
  google.on("GET", /\/calendar\/v3\/users\/me\/calendarList\/[^/]+$/, ({ url, email }) => {
    const found = calendarFor(email, segment(url, 6));
    if (!found) return google.json(404, { error: { message: "Not found" } });
    const { events: _, ...info } = found;
    return info;
  });
  const startOf = (e: GcalEvent) => Date.parse(e.start?.dateTime ?? `${e.start?.date}T00:00:00Z`);
  const endOf = (e: GcalEvent) => Date.parse(e.end?.dateTime ?? `${e.end?.date}T00:00:00Z`);
  google.on("GET", /\/calendar\/v3\/calendars\/[^/]+\/events$/, ({ url, email }) => {
    const calendar = calendarFor(email, segment(url, 4));
    if (!calendar) return google.json(404, { error: { message: "Not found" } });
    const from = Date.parse(url.searchParams.get("timeMin") ?? "");
    const to = Date.parse(url.searchParams.get("timeMax") ?? "");
    const q = url.searchParams.get("q")?.toLowerCase();
    return {
      items: calendar.events
        .filter((e) => e.status !== "cancelled" && startOf(e) < to && endOf(e) > from)
        .filter((e) => !q || `${e.summary} ${e.location ?? ""}`.toLowerCase().includes(q))
        .sort((a, b) => startOf(a) - startOf(b)),
    };
  });
  google.on("POST", /\/calendar\/v3\/calendars\/[^/]+\/events$/, ({ url, json, email }) => {
    const calendar = calendarFor(email, segment(url, 4));
    if (!calendar) return google.json(404, { error: { message: "Not found" } });
    const body = json() as GcalEvent & { conferenceData?: unknown };
    const id = nextId("e-");
    const event: GcalEvent = {
      ...body,
      id,
      status: "confirmed",
      htmlLink: `https://calendar.google.com/calendar/event?eid=${id}`,
      attendees: body.attendees?.length
        ? [
            me(email ?? ""),
            ...body.attendees.map((a) => ({ ...a, responseStatus: "needsAction" as const })),
          ]
        : undefined,
      ...(body.conferenceData
        ? { hangoutLink: `https://meet.google.com/new-${id}`, conferenceData: undefined }
        : {}),
    };
    calendar.events.push(event);
    return event;
  });
  const findEvent = (url: URL, email?: string) =>
    calendarFor(email, segment(url, 4))?.events.find((e) => e.id === segment(url, 6));
  google.on("GET", /\/calendar\/v3\/calendars\/[^/]+\/events\/[^/]+$/, ({ url, email }) => {
    return findEvent(url, email) ?? google.json(404, { error: { message: "Not found" } });
  });
  google.on("PATCH", /\/calendar\/v3\/calendars\/[^/]+\/events\/[^/]+$/, ({ url, json, email }) => {
    const event = findEvent(url, email);
    if (!event) return google.json(404, { error: { message: "Not found" } });
    const patch = json() as Partial<GcalEvent> & { conferenceData?: unknown };
    Object.assign(event, patch);
    if (patch.conferenceData) {
      event.hangoutLink = `https://meet.google.com/new-${event.id}`;
      event.conferenceData = undefined;
    }
    return event;
  });
  google.on("DELETE", /\/calendar\/v3\/calendars\/[^/]+\/events\/[^/]+$/, ({ url, email }) => {
    const calendar = calendarFor(email, segment(url, 4));
    const index = calendar?.events.findIndex((e) => e.id === segment(url, 6)) ?? -1;
    if (index < 0) return google.json(404, { error: { message: "Not found" } });
    calendar!.events.splice(index, 1);
    return new Response(null, { status: 204 });
  });

  // Tasks
  const day = (days: number) => `${isoDate(addDays(today, days))}T00:00:00.000Z`;
  const taskLists = new Map<string, { id: string; title: string; tasks: GoogleTask[] }[]>([
    [
      HOME,
      [
        {
          id: "home-list",
          title: "My Tasks",
          tasks: [
            { id: "ht1", title: "Book the boiler service", due: day(2), status: "needsAction" },
            { id: "ht2", title: "Buy wrapping paper", status: "needsAction" },
            { id: "ht3", title: "Renew the car insurance", due: day(9), status: "needsAction" },
            { id: "ht4", title: "Post the Christmas cards", status: "completed" },
          ],
        },
      ],
    ],
    [
      WORK,
      [
        {
          id: "work-list",
          title: "My Tasks",
          tasks: [
            {
              id: "wt1",
              title: "Send the Q1 plan to Priya",
              due: day(1),
              status: "needsAction",
            },
            { id: "wt2", title: "Review the brand guidelines draft", status: "needsAction" },
          ],
        },
        {
          id: "studio-list",
          title: "Studio",
          tasks: [{ id: "wt3", title: "Order new sketchbooks", status: "needsAction" }],
        },
      ],
    ],
  ]);
  const taskList = (url: URL, email?: string) =>
    taskLists.get(email ?? "")?.find((l) => l.id === segment(url, 4));
  google.on("GET", /\/tasks\/v1\/users\/@me\/lists$/, ({ email }) => ({
    items: (taskLists.get(email ?? "") ?? []).map(({ id, title }) => ({ id, title })),
  }));
  google.on("POST", /\/tasks\/v1\/users\/@me\/lists$/, ({ json, email }) => {
    const list = { id: nextId("list-"), title: (json() as { title: string }).title, tasks: [] };
    taskLists.get(email ?? "")?.push(list);
    return { id: list.id, title: list.title };
  });
  // Contacts: the same two people in the first account, and nobody in the second.
  google.on("GET", /\/v1\/people\/me\/connections$/, ({ email }) => ({
    connections:
      email === FAKE_IDENTITIES[0]?.email
        ? [
            {
              names: [{ displayName: "Priya Shah" }],
              phoneNumbers: [{ value: "+1 555 010 0199", type: "mobile" }],
              emailAddresses: [{ value: "priya@example.com" }],
              birthdays: [{ date: { month: 3, day: 9 } }],
            },
            {
              names: [{ displayName: "José Núñez" }],
              nicknames: [{ value: "Pepe" }],
              organizations: [{ name: "Fernhill Dental", title: "Dentist" }],
            },
          ]
        : [],
  }));
  google.on("GET", /\/tasks\/v1\/lists\/[^/]+\/tasks$/, ({ url, email }) => {
    const list = taskList(url, email);
    if (!list) return google.json(404, { error: { message: "Not found" } });
    const showDone = url.searchParams.get("showCompleted") === "true";
    return { items: list.tasks.filter((t) => showDone || t.status !== "completed") };
  });
  google.on("POST", /\/tasks\/v1\/lists\/[^/]+\/tasks$/, ({ url, json, email }) => {
    const list = taskList(url, email);
    if (!list) return google.json(404, { error: { message: "Not found" } });
    const task: GoogleTask = {
      ...(json() as GoogleTask),
      id: nextId("task-"),
      status: "needsAction",
    };
    list.tasks.push(task);
    return task;
  });
  google.on("GET", /\/tasks\/v1\/lists\/[^/]+\/tasks\/[^/]+$/, ({ url, email }) => {
    const task = taskList(url, email)?.tasks.find((t) => t.id === segment(url, 6));
    return task ?? google.json(404, { error: { message: "Not found" } });
  });
  google.on("PATCH", /\/tasks\/v1\/lists\/[^/]+\/tasks\/[^/]+$/, ({ url, json, email }) => {
    const task = taskList(url, email)?.tasks.find((t) => t.id === segment(url, 6));
    if (!task) return google.json(404, { error: { message: "Not found" } });
    Object.assign(task, json());
    return task;
  });
  google.on("DELETE", /\/tasks\/v1\/lists\/[^/]+\/tasks\/[^/]+$/, ({ url, email }) => {
    const list = taskList(url, email);
    const index = list?.tasks.findIndex((t) => t.id === segment(url, 6)) ?? -1;
    if (index < 0) return google.json(404, { error: { message: "Not found" } });
    list!.tasks.splice(index, 1);
    return new Response(null, { status: 204 });
  });

  // Drive: what each account keeps, with the text a search looks through.
  const doc = "application/vnd.google-apps.";
  const drive = [
    {
      email: HOME,
      id: "d-insurance",
      name: "Car insurance 2026.pdf",
      mimeType: "application/pdf",
      text: "Harbour Mutual. Your car insurance renews on 14 March 2027. The premium is £412.",
    },
    {
      email: HOME,
      id: "d-photo",
      name: "Car in the snow.jpg",
      mimeType: "image/jpeg",
      text: "",
    },
    {
      email: WORK,
      id: "d-plan",
      name: "Company car policy",
      mimeType: `${doc}document`,
      text: `# Company car policy\n\nPrivate use is fine.${"\n\nMore rules.".repeat(1000)}\n\nThe end.`,
    },
    {
      email: WORK,
      id: "d-form",
      name: "Lunch orders",
      mimeType: `${doc}form`,
      text: "",
    },
  ].map((file) => ({
    ...file,
    modifiedTime: new Date(ago(60 * 24 * 3)).toISOString(),
    webViewLink: `https://drive.google.com/file/d/${file.id}/view`,
  }));
  google.on("GET", /^\/drive\/v3\/files$/, ({ url, email }) => {
    const words = /fullText contains '(.*)'$/.exec(url.searchParams.get("q") ?? "")?.[1] ?? "";
    return {
      files: drive.filter(
        (file) =>
          file.email === email &&
          words
            .toLowerCase()
            .split(/\s+/)
            .every((word) => `${file.name} ${file.text}`.toLowerCase().includes(word)),
      ),
    };
  });
  google.on("GET", /^\/drive\/v3\/files\/[^/]+(\/export)?$/, async ({ url, email }) => {
    const file = drive.find((f) => f.email === email && f.id === url.pathname.split("/")[4]);
    if (!file) return google.json(404, { error: { message: "Not found" } });
    if (url.pathname.endsWith("/export")) return new Response(file.text);
    if (url.searchParams.get("alt") !== "media") return file;
    const { makePdf } = await import("./fixtures");
    return new Response(new Uint8Array(makePdf([file.text])));
  });

  let connected = 0;
  /** Who the next "Connect" signs in as: the account asked for, or the next pretend one. */
  const nextIdentity = (hint?: string) => {
    const known = FAKE_IDENTITIES.find((i) => i.email === hint);
    const identity = known ??
      FAKE_IDENTITIES[connected] ?? { email: `alex+${connected}@example.com`, name: "Alex Morgan" };
    if (!known) connected++;
    google.signIn.email = identity.email;
    google.signIn.name = identity.name;
    return identity;
  };

  return { google, nextIdentity, timeZone };
}

/**
 * Fake mode's Google: "Connect" signs straight in as the pretend owner, and Google's
 * services answer from the pretend world. FAKE_TIMEZONE sets the world's zone.
 */
export function installFakeGoogle(config: Config) {
  const world = createFakeGoogleWorld({ timeZone: process.env.FAKE_TIMEZONE || "Europe/London" });
  config.googleClientId ||= "fake-client.apps.googleusercontent.com";
  config.googleClientSecret ||= "fake-secret";
  setGoogleFetch(world.google.fetcher);
  setConsentOverride(({ state, loginHint }) => {
    world.nextIdentity(loginHint);
    return `/auth/google/callback?${new URLSearchParams({ code: "good-code", state })}`;
  });
  return world;
}
