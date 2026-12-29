/** Something Alfred reads the owner's email for, once it's switched on in Settings. */
export type MailWatch = {
  enabled: boolean;
  /** When the mail was last looked through, and what went wrong if it wasn't. */
  checkedAt: string | null;
  error: string | null;
};

/** Something bought that can still go back. */
export type ReturnRecord = {
  id: string;
  store: string;
  item: string;
  /** "$48.00", as the email has it. */
  price?: string;
  order?: string;
  /** The last day it can go back, as 2027-01-31. */
  by: string;
  /** The email only says how many days there are, so the day is counted from when it was sent. */
  isEstimate?: boolean;
  /** Sent back, kept, or removed. It stays, so that its next email doesn't bring it back. */
  isDone?: boolean;
  /** The day it was on its way back, so the refund can be looked for on the owner's cards. */
  sentBackOn?: string;
  /** The day the owner was reminded of. */
  told?: string;
  /** The email it came from; none when the owner said it. */
  account?: string;
  threadId?: string;
};
/** With the day in words, as small models count days badly. */
export type ReturnView = ReturnRecord & { says: string };
export type ReturnsState = MailWatch & { returns: ReturnView[] };
export type ReturnsResult = { returns?: ReturnView[]; note?: string; error?: string };

/** A tax form that has come, or should. */
export type TaxPaper = {
  id: string;
  /** The tax year it's for. */
  year: number;
  /** Who it's from, such as Fidelity. */
  payer: string;
  /** Such as 1099-DIV. */
  forms: string[];
  /** The day it was ready; none while it's still to come. */
  readyOn?: string;
  /** A corrected one came after the first. */
  isCorrected?: boolean;
  /** The day they said it would be there. */
  expectedOn?: string;
  /** The owner said it won't come. */
  isHidden?: boolean;
  /** The owner was told that it's late. */
  toldLate?: boolean;
  account?: string;
  threadId?: string;
};
export type TaxPaperView = TaxPaper & { status: "ready" | "coming" | "late"; says: string };
export type TaxState = MailWatch & { year: number; papers: TaxPaperView[]; summary: string };
export type TaxResult = Partial<Pick<TaxState, "year" | "papers" | "summary">> & {
  note?: string;
  error?: string;
};

/** An email conversation where someone hasn't answered. */
export type WaitingReply = {
  id: string;
  /** Who hasn't answered: the owner, or the other one. */
  on: "me" | "them";
  /** The other one, such as "Priya Nair <priya@example.com>". */
  person: string;
  subject: string;
  /** What was asked, in a few words. */
  what: string;
  /** When the last email was sent. */
  at: string;
  account: string;
  threadId: string;
  says: string;
};
export type RepliesState = MailWatch & { waiting: WaitingReply[] };
export type RepliesResult = { waiting?: WaitingReply[]; note?: string; error?: string };

/** A notification that comes by itself, and what went wrong with it last. */
export type DayNotice = { enabled: boolean; error: string | null };

/** Something that matters today: a flight, a weather warning, or a line of the day. */
export type Watched = {
  id: string;
  /** "Flight", "Weather warning", or the part of the day it's from, such as "Bills". */
  topic: string;
  level: "good" | "watch" | "bad";
  /** "AA 41 to Newark", or "Dentist". */
  title: string;
  /** "Tomorrow at 5:00 PM", or "4:00 PM, in 45 minutes". */
  when?: string;
  /** What it comes to, in a sentence. */
  says?: string;
  /** Why, the worst first. */
  reasons: string[];
  /** What couldn't be looked at, or has to be set up first. */
  note?: string;
  /** What to ask Alfred about it. */
  ask?: string;
  url?: string;
};

/** The one or two things that matter most right now, for the card on the new chat page. */
export type Watching = {
  checkedAt: string;
  watched: Watched[];
  /** How many other things the day has. */
  more: number;
  /** The parts of the day that couldn't be looked at, such as "Calendar". */
  problems: string[];
  /** The model is still choosing, or a service hasn't answered yet. */
  isChoosing: boolean;
  /** Nothing is connected that would tell him of the day. */
  isBlind: boolean;
};

/** One part of the owner's day. */
export type BriefSection = {
  title: string;
  lines: {
    text: string;
    url?: string;
    isUrgent?: boolean;
    /** When it starts, for what has a time. */
    at?: string;
    /** The booking of a trip it's from. */
    booking?: string;
  }[];
};
export type Brief = {
  /** Today, as 2026-12-27. */
  day: string;
  opening: string;
  sections: BriefSection[];
  /** What couldn't be looked at just now. */
  problems: string[];
  settings: { enabled: boolean; time: string };
  /** When to leave for something in the calendar, and birthdays a week ahead. */
  notices: { leave: DayNotice; birthdays: DayNotice };
};
