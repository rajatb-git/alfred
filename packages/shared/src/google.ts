/** What the Gmail and Calendar tools return. The server builds these and the web app's cards read them. */

export type EmailSummary = {
  /** The account's address, to pass back to other Gmail tools. */
  account: string;
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  /** The owner's local time, for Alfred to read out. */
  date: string;
  /** ISO time, for sorting and display. */
  timestamp: string;
  snippet: string;
  unread: boolean;
  starred: boolean;
  labels: string[];
};

export type GmailSearchResult = {
  query: string;
  results: EmailSummary[];
  /** Accounts that couldn't be searched, and why. */
  errors?: { account: string; error: string }[];
  error?: string;
};

export type EmailAttachmentInfo = {
  messageId: string;
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
};

export type EmailMessageView = {
  id: string;
  from: string;
  to: string;
  cc?: string;
  date: string;
  timestamp: string;
  body: string;
  /** True when Alfred only got the start of a long message. */
  shortened?: boolean;
  unread: boolean;
  attachments: EmailAttachmentInfo[];
};

export type EmailThreadView = {
  account: string;
  threadId: string;
  subject: string;
  messages: EmailMessageView[];
  error?: string;
};

export type DraftInput = {
  to: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  subject: string;
  body: string;
  attachmentIds?: string[];
  account?: string;
};

export type SentMailResult = {
  account?: string;
  id?: string;
  threadId?: string;
  to?: string[];
  subject?: string;
  attachments?: string[];
  draftId?: string;
  error?: string;
};

export type ReplyPreview = {
  account: string;
  threadId: string;
  to: string[];
  cc: string[];
  subject: string;
};

export type CalendarInfo = {
  account: string;
  id: string;
  name: string;
  primary: boolean;
  accessRole: string;
  timeZone?: string;
  color?: string;
};

export type CalendarEventView = {
  account: string;
  calendarId: string;
  id: string;
  title: string;
  /** Local time in the owner's zone, or a date for all-day events. */
  start: string;
  end: string;
  startIso: string;
  endIso: string;
  allDay: boolean;
  location?: string;
  description?: string;
  meetLink?: string;
  attendees?: { email: string; name?: string; response?: string; self?: boolean }[];
  /** The owner's own answer to an invitation. */
  myResponse?: "needsAction" | "declined" | "tentative" | "accepted";
  organizer?: string;
  htmlLink?: string;
  recurring?: boolean;
  /** The whole series rather than one of its dates, so a change touches every date. */
  series?: boolean;
  color?: string;
};

export type CalendarEventsResult = {
  timeMin: string;
  timeMax: string;
  events: CalendarEventView[];
  errors?: { account: string; error: string }[];
  error?: string;
};

export type FreeSlot = {
  start: string;
  end: string;
  startIso: string;
  endIso: string;
  minutes: number;
};

export type FreeTimeResult = {
  timeMin: string;
  timeMax: string;
  durationMinutes: number;
  accounts: string[];
  /** The working hours the search kept to, or null when any time would do. */
  workingHours?: { start: string; end: string; days: number[] } | null;
  slots: FreeSlot[];
  errors?: { account: string; error: string }[];
  error?: string;
};

export type CalendarChangeResult = {
  account?: string;
  event?: CalendarEventView;
  deleted?: boolean;
  response?: string;
  error?: string;
};

export type CalendarListResult = {
  calendars: CalendarInfo[];
  errors?: { account: string; error: string }[];
  error?: string;
};

/** Google's permission for Keep, asked for only when the owner turns Keep on for an account. */
export const KEEP_SCOPE = "https://www.googleapis.com/auth/keep";

/** One to-do from Google Tasks. */
export type TaskView = {
  id: string;
  listId: string;
  listTitle: string;
  account: string;
  title: string;
  notes?: string;
  /** The day it's due, as 2026-12-21. Google Tasks keeps no time of day. */
  due?: string;
  done: boolean;
  link?: string;
};

export type TasksResult = {
  tasks: TaskView[];
  lists: { account: string; id: string; title: string }[];
  errors?: { account: string; error: string }[];
  error?: string;
};

export type TaskChangeResult = {
  account?: string;
  task?: TaskView;
  deleted?: boolean;
  error?: string;
};

/** One note from Google Keep: text, or a checklist. */
export type KeepNoteView = {
  /** Keep's name for it, as notes/abc123. */
  id: string;
  account: string;
  title: string;
  text?: string;
  items?: { text: string; checked: boolean }[];
  updatedAt?: string;
};

export type KeepNotesResult = {
  notes: KeepNoteView[];
  errors?: { account: string; error: string }[];
  error?: string;
};

export type KeepChangeResult = {
  account?: string;
  note?: KeepNoteView;
  deleted?: boolean;
  error?: string;
};
