import { TOOL } from "@alfred/shared";
import { addDays, isoDate, localParts } from "../lib/zoned-time";
import { FAKE_IDENTITIES } from "./fake-google-world";
import type { ScriptStep } from "./mock-model";

const [HOME, WORK] = FAKE_IDENTITIES.map((i) => i.email) as [string, string];

function day(offset: number): string {
  const zone = process.env.FAKE_TIMEZONE || "Europe/London";
  const p = localParts(Date.now(), zone);
  return isoDate(addDays({ year: p.year, month: p.month, day: p.day }, offset));
}

const call = (toolName: string, input: Record<string, unknown>): ScriptStep => ({
  toolCalls: [{ toolName, input }],
});

/** What the fake model does when the owner asks about mail, the calendar, to-dos or files. */
export function googleStep(text: string): ScriptStep | undefined {
  const lower = text.toLowerCase();

  const files = /\bfiles about (.+?)\??$/.exec(lower);
  if (files) return call(TOOL.driveSearch, { query: files[1] });
  if (/\bread the insurance file\b/.test(lower)) {
    return call(TOOL.driveRead, { id: "d-insurance", account: HOME });
  }

  if (/\bemail priya\b/.test(lower)) {
    return call(TOOL.gmailSend, {
      to: "Priya",
      subject: "Running late",
      body: "Sorry, on my way.",
    });
  }

  // Tasks
  const addTask = /\badd (.+?) to my (?:tasks|to-?do list|to-?dos)\b/i.exec(text);
  if (addTask) return call(TOOL.tasksAdd, { title: addTask[1], due: day(1) });
  // A call filled in wrong, without the to-do, as small models sometimes make.
  if (/\btick off\b.*\bsomething\b/.test(lower)) return call(TOOL.tasksUpdate, { done: true });
  if (/\b(tick off|i've done|i have done)\b.*\bboiler\b/.test(lower)) {
    return call(TOOL.tasksUpdate, {
      taskId: "ht1",
      listId: "home-list",
      account: HOME,
      done: true,
    });
  }
  if (/\bdelete\b.*\bwrapping paper\b/.test(lower)) {
    return call(TOOL.tasksDelete, {
      taskId: "ht2",
      listId: "home-list",
      account: HOME,
      title: "Buy wrapping paper",
    });
  }
  if (/\b(to-?dos?|my tasks|task list)\b/.test(lower)) return call(TOOL.tasksList, {});

  const mailSearch = /^(?:search|look through) my (?:mail|email|inbox) for (.+)/i.exec(text);
  if (mailSearch) return call(TOOL.gmailSearch, { query: mailSearch[1] });
  if (/\b(inbox|unread|new mail|my email)\b/.test(lower))
    return call(TOOL.gmailSearch, { query: "is:unread" });
  if (/\b(menu|attachment)\b/.test(lower)) {
    return call(TOOL.gmailGetAttachment, {
      messageId: "m-lunch-1",
      filename: "sunday-menu.txt",
      account: HOME,
    });
  }
  if (/\bread\b.*\b(lunch|mum)/.test(lower))
    return call(TOOL.gmailReadThread, { threadId: "t-lunch", account: HOME });
  if (/\breply to mum\b/.test(lower)) {
    return call(TOOL.gmailReply, {
      threadId: "t-lunch",
      account: HOME,
      body: "Hi Mum,\n\nWe'd love to come on Sunday. I'll bring the **folding chairs**.\n\nLove, Alex",
    });
  }
  if (/\b(email|write to) sam\b/.test(lower)) {
    return call(TOOL.gmailSend, {
      to: "Sam Okafor <sam@lumen-studio.example>",
      cc: "kim@lumen-studio.example",
      subject: "Q1 budget looks good",
      body: "Hi Sam,\n\nThe Q1 draft looks right to me. The travel increase is fine given the two workshops.\n\n- Salaries: flat\n- Travel: up 12%\n\nThanks,\nAlex",
      account: WORK,
    });
  }
  if (/\bdraft\b/.test(lower)) {
    return call(TOOL.gmailCreateDraft, {
      to: "Dev Patel <dev@brightwater-plumbing.example>",
      subject: "Boiler service",
      body: "Hi Dev,\n\nThursday morning works well. The side gate will be open.\n\nThanks,\nAlex",
      account: HOME,
    });
  }
  if (/\barchive\b/.test(lower)) {
    return call(TOOL.gmailModify, {
      messageIds: ["m-parcel"],
      archive: true,
      markRead: true,
      account: HOME,
    });
  }
  if (/\b(free|find time|when can)\b/.test(lower)) {
    return call(TOOL.calendarFindFreeTime, {
      timeMin: day(0),
      // Five days always hold working time, whatever day and hour the test runs.
      timeMax: day(4),
      durationMinutes: 30,
    });
  }
  // An event a small model gets wrong, with no title and no time between start and end.
  if (/\bpencil in something\b/.test(lower)) {
    const at = `${day(1)}T09:00`;
    return call(TOOL.calendarCreateEvent, { summary: "", start: at, end: at });
  }
  if (/\bpencil in\b/.test(lower)) {
    return call(TOOL.calendarCreateEvent, {
      summary: "Dentist",
      start: `${day(1)}T09:00`,
      durationMinutes: 30,
    });
  }
  if (/\b(book|set up a meeting|add .+ to (?:my )?calendar)\b/.test(lower)) {
    return call(TOOL.calendarCreateEvent, {
      summary: "Coffee with Sam",
      start: `${day(1)}T14:00`,
      durationMinutes: 30,
      location: "Bean Counter, Canal St",
      attendees: ["Sam Okafor <sam@lumen-studio.example>"],
      addMeet: true,
      account: WORK,
    });
  }
  if (/\b(move|reschedule)\b/.test(lower)) {
    return call(TOOL.calendarUpdateEvent, {
      eventId: "e-budget",
      start: `${day(0)}T16:00`,
      account: WORK,
    });
  }
  if (/\b(cancel|delete)\b/.test(lower))
    return call(TOOL.calendarDeleteEvent, { eventId: "e-climb", account: HOME });
  const answer = /\b(accept|decline|maybe)\b/.exec(lower)?.[1];
  if (answer) {
    const response =
      answer === "accept" ? "accepted" : answer === "decline" ? "declined" : "tentative";
    return call(TOOL.calendarRespond, { eventId: "e-review", response, account: WORK });
  }
  if (/\b(calendar|what's on|agenda|schedule)\b/.test(lower)) {
    return call(TOOL.calendarListEvents, { timeMin: day(0), timeMax: day(0) });
  }
  return undefined;
}

type Result = Record<string, unknown>;

/** What the fake model says once one of Google's tools has answered. */
export function googleAnswer(
  toolName: string,
  value: Result,
  declined: string | undefined,
): string | undefined {
  const google = ["gmail_", "calendar_", "tasks_", "drive_"].some((p) => toolName.startsWith(p));
  if (!google) return undefined;
  if (declined) return "Understood. I've left it as it was.";
  if (typeof value.error === "string") return `That didn't work: ${value.error}`;
  if (value.error === true) return "I asked for that the wrong way. Which to-do do you mean?";
  switch (toolName) {
    case TOOL.gmailSearch: {
      const results = (value.results as { from: string; subject: string }[]) ?? [];
      if (!results.length) return "Nothing matches that in your mail.";
      const first = results[0]!;
      return `You have ${results.length} unread conversations. The newest is from ${first.from.replace(/\s*<.*>/, "")}: “${first.subject}”.`;
    }
    case TOOL.gmailReadThread:
      return "Mum's asking whether you and Jo can come for Sunday lunch, and whether you'd bring the folding chairs. Her menu is attached.";
    case TOOL.gmailGetAttachment:
      return "I've brought the menu into the chat: roast chicken, then apple crumble.";
    case TOOL.gmailCreateDraft:
      return "I've saved it as a draft in Gmail, ready for you to look over.";
    case TOOL.gmailSend:
    case TOOL.gmailReply:
      return "Sent.";
    case TOOL.gmailModify:
      return `Done: ${String(value.summary ?? "changed")}`;
    case TOOL.calendarListEvents: {
      const events = (value.events as { title: string; start: string; allDay: boolean }[]) ?? [];
      const timed = events.filter((e) => !e.allDay);
      if (!timed.length) return "Your calendar is clear today.";
      return `You have ${timed.length} things on today. First up is ${timed[0]!.title} at ${timed[0]!.start.slice(-5)}.`;
    }
    case TOOL.calendarFindFreeTime: {
      const slots = (value.slots as { start: string; end: string }[]) ?? [];
      if (!slots.length) return "I couldn't find a free half hour in that time.";
      return `The first free half hour is ${slots[0]!.start}. You're free until ${slots[0]!.end.slice(-5)}.`;
    }
    case TOOL.tasksList: {
      const tasks = (value.tasks as { title: string }[]) ?? [];
      if (!tasks.length) return "Your to-do list is clear.";
      return `You have ${tasks.length} things to do. The most pressing is “${tasks[0]!.title}”.`;
    }
    case TOOL.tasksAdd:
      return "Added to your tasks, due tomorrow.";
    case TOOL.tasksUpdate:
      return "Ticked off.";
    case TOOL.tasksDelete:
      return "Deleted.";
    case TOOL.driveSearch: {
      const found = (value.files as { name: string }[]) ?? [];
      return found.length ? `The likeliest of ${found.length} is ${found[0]!.name}.` : "No files.";
    }
    case TOOL.driveRead:
      return `It says: ${String(value.text).slice(0, 80)}`;
    case TOOL.calendarCreateEvent:
      return "It's in your calendar, and Sam has an invitation.";
    case TOOL.calendarUpdateEvent:
      return "Moved. Sam will see the new time.";
    case TOOL.calendarDeleteEvent:
      return "Deleted.";
    case TOOL.calendarRespond:
      return "I've let Kim know.";
    default:
      return "That's done.";
  }
}
