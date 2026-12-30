import type { DatedEpisode, ShowFacts, ShowFound, ShowKind } from "@alfred/shared";
import { unseal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { LiveError, live } from "../trips/live";
import { showSettings } from "./settings";

const TMDB = "https://api.themoviedb.org/3";
const DAY_SECONDS = 86_400;
/** Fewer votes say little about whether something is any good. */
const FEWEST_VOTES = 100;
const LOWEST_SCORE = 6.5;

type Listed = {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path?: string | null;
  overview?: string;
  popularity?: number;
  vote_average?: number;
  vote_count?: number;
};
type ListedEpisode = {
  season_number: number;
  episode_number: number;
  name?: string;
  air_date?: string | null;
} | null;
type Details = Listed & {
  genres?: { name: string }[];
  runtime?: number;
  episode_run_time?: number[];
  status?: string;
  seasons?: { season_number: number; episode_count: number }[];
  last_episode_to_air?: ListedEpisode;
  next_episode_to_air?: ListedEpisode;
  recommendations?: { results?: Listed[] };
  "watch/providers"?: { results?: Record<string, { flatrate?: { provider_name: string }[] }> };
  release_dates?: {
    results?: { iso_3166_1: string; release_dates: { type: number; release_date: string }[] }[];
  };
};

const NO_KEY = "Add a TMDB key in Settings, Connections, so Alfred can look up films and series.";

export async function ask<T>(
  db: Db,
  path: string,
  params: Record<string, string> = {},
  keep = DAY_SECONDS,
  key?: string,
): Promise<T> {
  const saved = key ?? (await showSettings(db)).key;
  if (!saved) throw new Error(NO_KEY);
  const query = new URLSearchParams(params);
  try {
    const answer = await live(`${TMDB}${path}?${query}`, keep, {
      authorization: `Bearer ${key ?? unseal(saved)}`,
    });
    return JSON.parse(answer) as T;
  } catch (error) {
    if (error instanceof LiveError && error.status === 401) {
      throw new Error(
        "TMDB turned the key down. Copy the API Read Access Token, the long one, from your TMDB settings.",
      );
    }
    throw new Error("Alfred couldn't reach TMDB, which knows about films and series. Try again.");
  }
}

function foundIn(listed: Listed, kind: ShowKind): ShowFound {
  const day = kind === "film" ? listed.release_date : listed.first_air_date;
  return {
    kind,
    tmdbId: listed.id,
    title: listed.title ?? listed.name ?? "No title",
    year: day ? Number(day.slice(0, 4)) : undefined,
    poster: listed.poster_path ?? undefined,
    overview: listed.overview || undefined,
  };
}

/** Films and series by their name, the best known first. */
export async function searchShows(
  db: Db,
  query: string,
): Promise<(ShowFound & { popularity: number })[]> {
  const { results = [] } = await ask<{ results?: Listed[] }>(db, "/search/multi", { query });
  return results
    .filter(({ media_type }) => media_type === "movie" || media_type === "tv")
    .slice(0, 10)
    .map((listed) => ({
      ...foundIn(listed, listed.media_type === "movie" ? "film" : "series"),
      popularity: listed.popularity ?? 0,
    }));
}

/** Everything about one, with what TMDB recommends to those who like it, the best fit first. */
export async function lookUp(
  db: Db,
  kind: ShowKind,
  tmdbId: number,
  keep = DAY_SECONDS,
): Promise<{ found: ShowFound; facts: ShowFacts; similar: ShowFound[] }> {
  const { region } = await showSettings(db);
  const isFilm = kind === "film";
  const said = await ask<Details>(
    db,
    `/${isFilm ? "movie" : "tv"}/${tmdbId}`,
    {
      append_to_response: `recommendations,watch/providers${isFilm ? ",release_dates" : ""}`,
    },
    keep,
  );
  const dated = (episode?: ListedEpisode): DatedEpisode | undefined =>
    episode?.air_date
      ? {
          season: episode.season_number,
          episode: episode.episode_number,
          title: episode.name || undefined,
          airs: episode.air_date,
        }
      : undefined;
  const providers = said["watch/providers"]?.results?.[region]?.flatrate ?? [];
  const releases = said.release_dates?.results?.find(({ iso_3166_1 }) => iso_3166_1 === region);
  // 4 is TMDB's number for a digital release.
  const home = releases?.release_dates.find(({ type }) => type === 4)?.release_date.slice(0, 10);
  return {
    found: foundIn(said, kind),
    facts: {
      genres: said.genres?.map(({ name }) => name) ?? [],
      minutes: said.runtime || said.episode_run_time?.[0] || undefined,
      services: [...new Set(providers.map(({ provider_name }) => serviceName(provider_name)))],
      over:
        said.status === "Canceled" ? "cancelled" : said.status === "Ended" ? "ended" : undefined,
      seasons: (said.seasons ?? [])
        .filter(({ season_number }) => season_number > 0)
        .map(({ season_number, episode_count }) => ({
          number: season_number,
          episodes: episode_count,
        })),
      last: dated(said.last_episode_to_air),
      next: dated(said.next_episode_to_air),
      ...(isFilm ? { out: said.release_date || undefined, home } : {}),
    },
    similar: (said.recommendations?.results ?? [])
      .filter(
        ({ vote_average = 0, vote_count = 0 }) =>
          vote_average >= LOWEST_SCORE && vote_count >= FEWEST_VOTES,
      )
      .map((listed) => foundIn(listed, kind)),
  };
}

/** TMDB lists plans and resellers apart: "Netflix Standard with Ads", "HBO Max Amazon Channel". */
export const serviceName = (name: string) =>
  name
    .replace(/ (Standard |Basic )?with Ads$| (Amazon|Apple TV|Roku Premium) Channel$/i, "")
    .trim();

/** The streaming services where the owner lives, the biggest first. */
export async function listServices(db: Db): Promise<string[]> {
  const { region } = await showSettings(db);
  type Provider = {
    provider_name: string;
    display_priorities?: Record<string, number>;
  };
  const { results = [] } = await ask<{ results?: Provider[] }>(db, "/watch/providers/tv", {
    watch_region: region,
  });
  const rank = ({ display_priorities }: Provider) => display_priorities?.[region] ?? 999;
  const names = [...results]
    .sort((a, b) => rank(a) - rank(b))
    .map(({ provider_name }) => serviceName(provider_name));
  return [...new Set(names)].slice(0, 24);
}
