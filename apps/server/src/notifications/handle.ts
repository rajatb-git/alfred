import type { NotificationLogEntry } from "@alfred/shared";
import type { Db } from "../db/client";
import { callHome, getHome, type SavedHome } from "../home/connection";
import { sendToPhone } from "../home/tools";
import { sendPush } from "../push/push";
import { services } from "../services";
import { prepareImage } from "../uploads/image";
import { saveUpload } from "../uploads/store";
import { decide } from "./decide";
import { type FrigateSeen, readFrigate, readPlain, topicMatches } from "./read";
import { addLogEntry, getNotifications } from "./store";

/** Frigate reviews already notified, so one visit is one notification. */
const frigateSeen: FrigateSeen = new Map();

/** What a tap opens when a notification has no page of its own. */
const LOG_PAGE = "/settings/notifications";

/**
 * Keeps a copy of Frigate's snapshot, fetched through Home Assistant, so Alfred's own
 * notification can show it. Its address needs the owner signed in. Undefined when there's none.
 */
async function keepSnapshot(db: Db, home: SavedHome, image: string, title: string) {
  try {
    const response = await callHome(home, image);
    const picture = await prepareImage(Buffer.from(await response.arrayBuffer()));
    const upload = await saveUpload(db, services().config.dataDir, {
      name: `${title || "Snapshot"}.${picture.mime === "image/png" ? "png" : "jpg"}`,
      mime: picture.mime,
      data: picture.data,
    });
    return `/api/uploads/${upload.id}/content`;
  } catch (error) {
    console.error("[alfred] couldn't fetch the snapshot for a notification:", error);
    return undefined;
  }
}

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

  const home = await getHome(db);
  const picture =
    out.image && home ? await keepSnapshot(db, home, out.image, out.title) : undefined;
  const push = await sendPush(db, {
    title: out.title || source.name,
    body: out.message,
    url: out.url ?? LOG_PAGE,
    ...(picture ? { image: picture } : {}),
  });
  if (push.sent) places.push(`Alfred on ${push.sent === 1 ? "1 device" : `${push.sent} devices`}`);
  else if (push.error) problems.push(push.error);

  if (source.homeAssistant) {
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
      // The action already says it wasn't sent; the reason says what Alfred decided, and why.
      reason: `${decision.reason} ${problems.join(" ")}`,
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
