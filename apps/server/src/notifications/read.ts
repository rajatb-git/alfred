/**
 * A notification as Alfred reads it. `image` is a Home Assistant path, for Frigate snapshots, and
 * `url` the page it's about, such as a news story.
 */
export type Note = { title: string; message: string; image?: string; url?: string };

const MAX_MESSAGE = 2000;

/** MQTT topic matching: `+` is one level, and `#` at the end is the rest, or nothing. */
export function topicMatches(filter: string, topic: string): boolean {
  const want = filter.split("/");
  const have = topic.split("/");
  for (let i = 0; i < want.length; i++) {
    if (want[i] === "#") return true;
    if (i >= have.length) return false;
    if (want[i] !== "+" && want[i] !== have[i]) return false;
  }
  return want.length === have.length;
}

/** JSON with title, message and url uses them; other JSON or plain text becomes the message. */
export function readPlain(payload: string): Note {
  let title = "";
  let message = payload.trim();
  let url: string | undefined;
  try {
    const parsed = JSON.parse(payload) as { title?: unknown; message?: unknown; url?: unknown };
    if (parsed && typeof parsed === "object") {
      if (typeof parsed.title === "string") title = parsed.title;
      if (typeof parsed.message === "string") message = parsed.message;
      if (typeof parsed.url === "string" && /^https?:\/\//i.test(parsed.url)) url = parsed.url;
    }
  } catch {
    // Plain text, as it came.
  }
  return { title, message: message.slice(0, MAX_MESSAGE), ...(url ? { url } : {}) };
}

/** A message from `frigate/reviews`, or from `frigate/events`, which names one object instead. */
type FrigateReview = {
  type?: string;
  after?: {
    id?: string;
    camera?: string;
    severity?: string;
    data?: { objects?: string[]; zones?: string[]; sub_labels?: string[]; detections?: string[] };
    label?: string;
    sub_label?: string | [string, number] | null;
    current_zones?: string[];
    has_snapshot?: boolean;
  };
};

/** How many times each review has been notified, and the objects it was notified for. */
export type FrigateSeen = Map<string, { objects: Set<string>; times: number }>;

const MAX_TIMES = 2;

const cameraName = (camera: string) => {
  const spaced = camera.replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

/**
 * A Frigate review or event as a note: on its first message, and once more when an update adds
 * a new kind of object (a person where there was only a car). Null when there's nothing new to say.
 */
export function readFrigate(payload: string, seen: FrigateSeen): Note | null {
  let review: FrigateReview;
  try {
    review = JSON.parse(payload) as FrigateReview;
  } catch {
    return null;
  }
  const after = review.after;
  const id = after?.id;
  if (!id || !after.camera) return null;
  if (review.type === "end") {
    seen.delete(id);
    return null;
  }
  // Frigate's objects can carry a suffix, as "person-verified"; the kind is before it.
  const named = after.data?.objects ?? (after.label ? [after.label] : []);
  const objects = [...new Set(named.map((o) => o.split("-")[0] ?? o))];
  const before = seen.get(id);
  if (review.type === "new" && !before) {
    seen.set(id, { objects: new Set(objects), times: 1 });
  } else if (review.type === "update" && before) {
    const added = objects.filter((o) => !before.objects.has(o));
    if (!added.length || before.times >= MAX_TIMES) return null;
    for (const o of added) before.objects.add(o);
    before.times += 1;
  } else {
    return null;
  }

  const data = after.data ?? {};
  const zones = data.zones ?? after.current_zones ?? [];
  const subLabel = Array.isArray(after.sub_label) ? after.sub_label[0] : after.sub_label;
  const subLabels = data.sub_labels ?? (subLabel ? [subLabel] : []);
  const parts: string[] = [];
  if (zones.length) parts.push(`In ${zones.join(", ").replace(/_/g, " ")}.`);
  if (subLabels.length) parts.push(`Recognised: ${subLabels.join(", ")}.`);
  if (after.severity)
    parts.push(`${after.severity.charAt(0).toUpperCase()}${after.severity.slice(1)}.`);
  // A review's snapshot is its first detection's; an event's is its own.
  const detection = data.detections?.[0] ?? (after.has_snapshot ? id : undefined);
  return {
    title: `${cameraName(after.camera)}: ${objects.join(", ") || "motion"}`,
    message: parts.join(" "),
    ...(detection ? { image: `/api/frigate/notifications/${detection}/snapshot.jpg` } : {}),
  };
}
