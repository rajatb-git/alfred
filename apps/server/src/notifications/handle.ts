import type { NotificationLogEntry } from "@alfred/shared";
import type { Db } from "../db/client";
import { getHome } from "../home/connection";
import { sendToPhone } from "../home/tools";
import { sendPush } from "../push/push";
import { decide } from "./decide";
import { type FrigateSeen, readFrigate, readPlain, topicMatches } from "./read";
import { addLogEntry, getNotifications } from "./store";

/** Frigate reviews already notified, so one visit is one notification. */
const frigateSeen: FrigateSeen = new Map();

/** What a tap on one of these notifications opens. */
const LOG_PAGE = "/settings/notifications";

/**
 * Reads one message from the broker, decides whether it matters, sends it on if it does, and
 * logs what happened. `sourceId` picks the source, for a message tried from Settings.
 * Null when no source takes the message or it says nothing new.
 */
export async function handleMessage(
  db: Db,
  topic: string,
  payload: string,
  sourceId?: string,
): Promise<NotificationLogEntry | null> {
  const saved = await getNotifications(db);
  const source = sourceId
    ? saved?.sources.find((s) => s.id === sourceId)
    : saved?.sources.find((s) => topicMatches(s.topic, topic));
  if (!saved || !source) return null;
  const note = source.kind === "frigate" ? readFrigate(payload, frigateSeen) : readPlain(payload);
  if (!note) return null;

  const base = {
    sourceName: source.name,
    topic,
    receivedAt: new Date().toISOString(),
    title: note.title,
    message: note.message,
  };
  const decision = await decide(note, source, saved.timezone || "UTC");
  if (decision.action === "drop") {
    return addLogEntry(db, { ...base, action: "dropped", reason: decision.reason });
  }

  const out =
    decision.action === "rewrite"
      ? { ...note, title: decision.title?.trim() || note.title, message: decision.message ?? "" }
      : note;
  const places: string[] = [];
  const problems: string[] = [];

  const push = await sendPush(db, {
    title: out.title || source.name,
    body: out.message,
    url: LOG_PAGE,
  });
  if (push.sent) places.push(`Alfred on ${push.sent === 1 ? "1 device" : `${push.sent} devices`}`);
  else if (push.error) problems.push(push.error);

  if (source.homeAssistant) {
    const home = await getHome(db);
    try {
      const result = home
        ? await sendToPhone(home, out, saved.phone || undefined)
        : { error: "Home Assistant isn't connected." };
      if (result.error) problems.push(result.error);
      else places.push("Home Assistant");
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }

  if (!places.length) {
    return addLogEntry(db, {
      ...base,
      action: "not-sent",
      sentTitle: out.title,
      sentMessage: out.message,
      reason: `Not sent: ${problems.join(" ")}`,
    });
  }
  return addLogEntry(db, {
    ...base,
    action: decision.action === "rewrite" ? "rewritten" : "sent",
    sentTitle: out.title,
    sentMessage: out.message,
    delivered: places.join(" and "),
    reason: problems.length ? `${decision.reason} (${problems.join(" ")})` : decision.reason,
  });
}
