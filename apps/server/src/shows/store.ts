import type {
  Episode,
  ShowFacts,
  ShowFound,
  ShowRating,
  ShowRecord,
  ShowStatus,
  ShowView,
} from "@alfred/shared";
import { dayWords, inDays } from "../bills/store";
import { all, type Db, run } from "../db/client";
import { lookUp } from "./tmdb";

export const idOf = ({ kind, tmdbId }: ShowFound) => `${kind}-${tmdbId}`;

/** Each with the news of it that was told. */
export async function allShows(db: Db): Promise<{ show: ShowRecord; told: string[] }[]> {
  const rows = await all<{ show: string; told: string }>(db, "SELECT show, told FROM shows");
  return rows.map(({ show, told }) => ({ show: JSON.parse(show), told: JSON.parse(told) }));
}

export const findShow = async (db: Db, id: string) =>
  (await allShows(db)).find(({ show }) => show.id === id);

export const keepShow = (db: Db, show: ShowRecord, told: string[]) =>
  run(db, "INSERT OR REPLACE INTO shows (id, show, told) VALUES (?, ?, ?)", [
    show.id,
    JSON.stringify(show),
    JSON.stringify(told),
  ]);

export const removeShow = (db: Db, id: string) => run(db, "DELETE FROM shows WHERE id = ?", [id]);

/** Which episode it is, counted from the very first. */
const countTo = ({ seasons }: ShowFacts, { season, episode }: Episode) =>
  seasons.reduce((sum, s) => (s.number < season ? sum + s.episodes : sum), 0) + episode;

/** How many episodes are out that the owner hasn't seen. */
const waitingOf = ({ facts, seen }: ShowRecord) =>
  facts.last ? Math.max(0, countTo(facts, facts.last) - (seen ? countTo(facts, seen) : 0)) : 0;

/** The episode after the last one they saw, if it's out. */
export function upNext(show: ShowRecord): Episode | undefined {
  if (show.kind === "film" || !waitingOf(show)) return undefined;
  const { facts, seen } = show;
  const first = { season: facts.seasons[0]?.number ?? 1, episode: 1 };
  if (!seen) return first;
  const season = facts.seasons.find(({ number }) => number === seen.season);
  if (season && seen.episode < season.episodes) return { ...seen, episode: seen.episode + 1 };
  const after = facts.seasons.find(({ number }) => number > seen.season);
  return after && { season: after.number, episode: 1 };
}

/** News of a film or series, each with a name of its own, so it's told once. */
export function newsOf(
  show: ShowRecord,
  today: string,
  theirs: string[],
): { key: string; says: string }[] {
  const { kind, title, status, facts } = show;
  const { last, next, over, out } = facts;
  if (status === "stopped") return [];
  const theirOwn = facts.services.filter((name) => theirs.includes(name));
  const services = theirOwn.length ? theirOwn : facts.services;
  const where = services.length ? `, on ${services.slice(0, 2).join(" and ")}` : "";
  const news: { key: string; says: string }[] = [];
  if (kind === "film") {
    if (status !== "want") return [];
    // With their services known, only one of those counts.
    if (theirs.length ? theirOwn.length : services.length) {
      return [{ key: "streaming", says: `${title} can be watched now${where}.` }];
    }
    return out && out <= today ? [{ key: "out", says: `${title} is out.` }] : [];
  }
  if (next?.episode === 1 && next.airs > today) {
    news.push({
      key: `season-${next.season}-on-${next.airs}`,
      says: `Season ${next.season} of ${title} starts ${dayWords(next.airs)}${where}.`,
    });
  }
  if (over === "cancelled" && status !== "want") {
    news.push({ key: "cancelled", says: `${title} was cancelled, so there won't be more of it.` });
  }
  if (!last || status === "want") return news;
  const waiting = waitingOf(show);
  // Someone who's still behind doesn't need to hear of each new one.
  if (waiting === last.episode && last.season > 1) {
    const count = waiting === 1 ? "its first episode is" : `${waiting} episodes are`;
    news.push({
      key: `season-${last.season}`,
      says: `Season ${last.season} of ${title} has begun: ${count} out${where}.`,
    });
  } else if (waiting === 1) {
    news.push({
      key: `episode-${last.season}-${last.episode}`,
      says: `Season ${last.season}, episode ${last.episode} of ${title} is out${where}.`,
    });
  }
  return news;
}

/** Where the owner is with it, in words, as small models count episodes and days badly. */
function sentence(show: ShowRecord, today: string): string {
  const { kind, status, facts } = show;
  const { next, over, out, home, services } = facts;
  const on = services.length ? `on ${services.slice(0, 2).join(" and ")}` : "";
  if (status === "stopped") return "You stopped watching it.";
  const day = (date: string) => `${dayWords(date)} (${inDays(date, today)})`;
  if (kind === "film") {
    if (status === "watched") return "You've seen it.";
    if (on) return `You can watch it ${on}.`;
    if (home && home > today) return `You can watch it at home from ${day(home)}.`;
    if (out && out > today) return `It comes out ${day(out)}.`;
    return "It's out, but not on a streaming service yet.";
  }
  const waiting = waitingOf(show);
  const comes = next
    ? `Season ${next.season}, episode ${next.episode} comes ${day(next.airs)}`
    : "";
  if (status === "want") {
    if (!waiting) return comes ? `${comes}.` : "It hasn't started yet.";
    const count = facts.seasons.filter(({ number }) => number <= (facts.last?.season ?? 0)).length;
    return `${count === 1 ? "One season is" : `${count} seasons are`} out${on && `, ${on}`}.`;
  }
  if (waiting) {
    const { season, episode } = upNext(show)!;
    const count = waiting === 1 ? "It's the only one waiting" : `${waiting} episodes are waiting`;
    return `Season ${season}, episode ${episode} is next. ${count}${on && `, ${on}`}.`;
  }
  if (comes) return `You're up to date. ${comes}.`;
  if (over) return `You've seen all of it. It ${over === "ended" ? "has ended" : "was cancelled"}.`;
  return "You're up to date. There's no date yet for more.";
}

export const viewOf = (show: ShowRecord, today: string): ShowView => ({
  ...show,
  says: sentence(show, today),
  waiting: show.kind === "series" && show.status !== "stopped" ? waitingOf(show) : 0,
  upNext: upNext(show),
});

/** The ones with something to watch come first, then what's coming soonest, then by name. */
export async function listShows(db: Db, today: string): Promise<ShowView[]> {
  const rank = ({ status, waiting }: ShowView) =>
    status === "watching" ? (waiting ? 0 : 1) : status === "watched" && waiting ? 0 : 2;
  return (await allShows(db))
    .map(({ show }) => viewOf(show, today))
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (a.facts.next?.airs ?? "9999").localeCompare(b.facts.next?.airs ?? "9999") ||
        a.title.localeCompare(b.title),
    );
}

export type ShowChange = {
  status?: ShowStatus;
  rating?: ShowRating;
  /**
   * The last episode they've seen. Without an episode, it's all of that season that's out, and null
   * when they haven't seen any.
   */
  seen?: { season: number; episode?: number } | null;
};

/**
 * Notes what the owner said of a film or series, which is added when it isn't there yet. Gives
 * back what can't be right about it, such as a season there never was.
 */
export async function changeShow(
  db: Db,
  found: ShowFound,
  change: ShowChange,
  today: string,
  theirs: string[],
): Promise<ShowRecord | { problem: string }> {
  const known = await findShow(db, idOf(found));
  let show: ShowRecord;
  if (known) show = known.show;
  else {
    const { found: full, facts } = await lookUp(db, found.kind, found.tmdbId);
    show = { ...full, id: idOf(full), status: "want", facts, addedAt: new Date().toISOString() };
  }
  const { facts } = show;
  let { status = show.status } = change;
  let seen = show.seen;
  if (show.kind === "series") {
    if (change.seen) {
      const season = facts.seasons.find(({ number }) => number === change.seen!.season);
      if (!season) {
        const count = facts.seasons.length;
        return { problem: `${show.title} has ${count} ${count === 1 ? "season" : "seasons"}.` };
      }
      const isOnAir = facts.last?.season === season.number;
      const mostOut = isOnAir ? facts.last!.episode : season.episodes;
      if ((change.seen.episode ?? 1) > Math.max(mostOut, season.episodes)) {
        return {
          problem: `Season ${season.number} of ${show.title} has ${season.episodes} episodes.`,
        };
      }
      seen = { season: season.number, episode: change.seen.episode ?? mostOut };
      // "I finished season 2" with a third one out isn't the end of it.
      if (status !== "stopped") status = waitingOf({ ...show, seen }) ? "watching" : status;
      if (status === "want") status = "watching";
    } else if (change.seen === null || change.status === "want") {
      seen = undefined;
    } else if (change.status === "watched" && facts.last) {
      seen = { season: facts.last.season, episode: facts.last.episode };
    }
    const isAllSeen = seen && !waitingOf({ ...show, seen });
    if (isAllSeen && facts.over && !facts.next && status === "watching") status = "watched";
  } else if (status === "watching") {
    // Nobody keeps their place in a film.
    status = "want";
  }
  show = { ...show, status, seen, rating: change.rating ?? show.rating };
  // What's already so when it's added or changed is no news.
  const told = newsOf(show, today, theirs).map(({ key }) => key);
  await keepShow(db, show, [...new Set([...(known?.told ?? []), ...told])]);
  return show;
}
