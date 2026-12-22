import type { Db } from "../db/client";
import { takeDueUpkeep } from "../manuals/upkeep";
import { sendPush } from "../push/push";
import { takeDueReminders } from "./store";

const CHECK_EVERY_MS = 15_000;

/** Sends the reminders and upkeep that are due. */
export async function sendDue(db: Db, now = new Date()): Promise<void> {
  for (const reminder of await takeDueReminders(db, now)) {
    await sendPush(db, {
      title: "Reminder",
      body: reminder.text,
      url: "/settings/schedules",
      tag: reminder.id,
    });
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
