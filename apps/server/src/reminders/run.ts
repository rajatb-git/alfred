import type { ReminderRecord } from "@alfred/shared";
import type { Db } from "../db/client";
import { takeDueUpkeep } from "../manuals/upkeep";
import { sendPush } from "../push/push";
import { dueReminders, moveOn } from "./store";

const CHECK_EVERY_MS = 15_000;
/** Later than this, it says when it was for. */
const LATE_MS = 5 * 60_000;

/** "\nThis was for 3:00 PM", or with its day when that has gone by. */
function lateNote({ nextAt, timezone }: ReminderRecord, now: Date): string {
  const due = new Date(nextAt);
  if (now.getTime() - due.getTime() < LATE_MS) return "";
  const dayOf = (at: Date) => at.toLocaleDateString("en-US", { timeZone: timezone });
  const when = due.toLocaleString("en-US", {
    timeZone: timezone,
    ...(dayOf(due) !== dayOf(now) && { weekday: "long", month: "long", day: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
  return `\nThis was for ${when}.`;
}

/**
 * Sends the reminders and upkeep that are due. A reminder that couldn't go out, such as without a
 * connection, stays and is tried again.
 */
export async function sendDue(db: Db, now = new Date()): Promise<void> {
  for (const reminder of await dueReminders(db, now)) {
    const { sent } = await sendPush(db, {
      title: "Reminder",
      body: reminder.text + lateNote(reminder, now),
      url: "/settings/schedules",
      tag: reminder.id,
    });
    if (sent) await moveOn(db, reminder, now);
  }
  for (const { id, product, task } of await takeDueUpkeep(db, now)) {
    await sendPush(db, {
      title: `${product}: ${task}`,
      body: "It's due. Tell Alfred when it's done.",
      url: "/settings/manuals",
      tag: id,
    });
  }
}

export function startReminders(db: Db): void {
  let sending = false;
  const check = async () => {
    if (sending) return;
    sending = true;
    try {
      await sendDue(db);
    } catch (error) {
      console.error("[alfred] couldn't send a reminder:", error);
    } finally {
      sending = false;
    }
  };
  setInterval(() => void check(), CHECK_EVERY_MS).unref();
  void check();
}
