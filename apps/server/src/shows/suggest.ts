import type { ShowFound, ShowSuggestion } from "@alfred/shared";
import type { Db } from "../db/client";
import { showSettings } from "./settings";
import { allShows, idOf } from "./store";
import { lookUp } from "./tmdb";

const LIKING = { loved: 3, liked: 2, disliked: -2 };
/** Looked at closely, for their services and length. Their own services then put some ahead. */
const LOOKED_AT = 14;
const MOST = 8;
const DAY_SECONDS = 86_400;

/**
 * What the owner may like, from what others who like the same watch. All worked out here: a model
 * asked for this makes up titles, and gives ones they've seen. Those in `skip` were shown already,
 * and they'd like others.
 */
export async function suggestShows(db: Db, skip: string[] = []): Promise<ShowSuggestion[]> {
  const { services: theirs, dismissed } = await showSettings(db);
  const shows = (await allShows(db)).map(({ show }) => show);
  const left = new Set([...shows.map(({ id }) => id), ...dismissed, ...skip]);
  const scores = new Map<string, { found: ShowFound; score: number; from: string[] }>();
  // What they want to see says something too, only less.
  const liked = [...shows].sort((a, b) => b.addedAt.localeCompare(a.addedAt)).slice(0, 40);
  for (const show of liked) {
    const weight = show.rating
      ? LIKING[show.rating]
      : show.status === "stopped"
        ? -1
        : show.status === "want"
          ? 0.5
          : 1;
    const { similar } = await lookUp(db, show.kind, show.tmdbId, 7 * DAY_SECONDS);
    similar.forEach((found, place) => {
      const id = idOf(found);
      if (left.has(id)) return;
      const known = scores.get(id) ?? { found, score: 0, from: [] };
      known.score += weight * (1 - place / 40);
      if (weight > 0) known.from.push(show.title);
      scores.set(id, known);
    });
  }
  const best = [...scores.values()]
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, LOOKED_AT);
  const loved = new Set(shows.filter(({ rating }) => rating === "loved").map(({ title }) => title));
  const looked = await Promise.all(
    best.map(async ({ found, score, from }) => {
      const { facts } = await lookUp(db, found.kind, found.tmdbId, 7 * DAY_SECONDS);
      const isOnTheirs = facts.services.some((name) => theirs.includes(name));
      const because = [...from].sort((a, b) => Number(loved.has(b)) - Number(loved.has(a)));
      const suggestion: ShowSuggestion = {
        ...found,
        id: idOf(found),
        why: `Because you ${loved.has(because[0]!) ? "loved" : "picked"} ${because.slice(0, 2).join(" and ")}.`,
        genres: facts.genres.slice(0, 3),
        minutes: facts.minutes,
        services: facts.services,
        isOnTheirs,
      };
      return { suggestion, score: isOnTheirs ? score * 1.5 : score };
    }),
  );
  return looked
    .sort((a, b) => b.score - a.score)
    .slice(0, MOST)
    .map(({ suggestion }) => suggestion);
}
