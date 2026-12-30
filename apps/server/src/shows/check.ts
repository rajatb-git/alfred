import type { Db } from "../db/client";
import { isoDate, localParts } from "../lib/zoned-time";
import { sendPush } from "../push/push";
import { changeShowSettings, showSettings } from "./settings";
import { allShows, keepShow, newsOf } from "./store";
import { lookUp } from "./tmdb";

const CHECK_EVERY_MS = 15 * 60_000;
/** Late in the afternoon, when an evening can still be planned around it. */
const LOOK_HOUR = 17;

/** Looks each one up again, and gives what's new since the owner was last told. */
export async function lookForNews(db: Db): Promise<string[]> {
  const { services, timezone } = await showSettings(db);
  const today = isoDate(localParts(Date.now(), timezone));
  const news: string[] = [];
  for (const { show } of await allShows(db)) {
    // Nothing more comes of these.
    if (show.status === "stopped") continue;
    if (show.kind === "film" && show.status === "watched") continue;
    if (show.status === "watched" && show.facts.over && !show.facts.next) continue;
    const { facts } = await lookUp(db, show.kind, show.tmdbId, 0);
    // They may have changed it on its page meanwhile.
    const now = (await allShows(db)).find((other) => other.show.id === show.id);
    if (!now) continue;
    const updated = { ...now.show, facts };
    const fresh = newsOf(updated, today, services).filter(({ key }) => !now.told.includes(key));
    await keepShow(db, updated, [...now.told, ...fresh.map(({ key }) => key)]);
    news.push(...fresh.map(({ says }) => says));
  }
  return news;
}

/** Once a day, from the late afternoon on. */
export async function checkShows(db: Db): Promise<void> {
  const { key, notify, timezone, checkedOn } = await showSettings(db);
  const now = localParts(Date.now(), timezone);
  const today = isoDate(now);
  if (!key || checkedOn === today || now.hour < LOOK_HOUR) return;
  let news: string[] = [];
  let error: string | undefined;
  try {
    news = await lookForNews(db);
  } catch (problem) {
    error = (problem as Error).message;
  }
  // One that didn't work is tried again in a while.
  await changeShowSettings(db, { error, ...(error ? {} : { checkedOn: today }) });
  if (!news.length || !notify) return;
  const more = news.length > 4 ? ` And ${news.length - 4} more.` : "";
  await sendPush(db, {
    title: "For your watchlist",
    body: news.slice(0, 4).join(" ") + more,
    url: "/shows",
    tag: "shows",
  });
}

export function startShows(db: Db): void {
  const check = () =>
    void checkShows(db).catch((error) =>
      console.error("[alfred] couldn't look for new episodes:", error),
    );
  setInterval(check, CHECK_EVERY_MS).unref();
  check();
}
