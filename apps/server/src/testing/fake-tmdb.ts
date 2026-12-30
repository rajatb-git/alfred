/** A pretend TMDB with a few made-up films and series, by their number there. */
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const on = (...names: string[]) => ({
  results: { US: { flatrate: names.map((provider_name) => ({ provider_name })) } },
});
const episode = (season_number: number, episode_number: number, air_date: string) => ({
  season_number,
  episode_number,
  air_date,
  name: "The Tide",
});
const seasons = (...counts: number[]) =>
  [2, ...counts].map((episode_count, season_number) => ({ season_number, episode_count }));
const rated = {
  poster_path: "/poster.jpg",
  vote_average: 8.1,
  vote_count: 900,
  overview: "People by the sea keep a secret.",
};

const SHOWS = () => ({
  101: {
    name: "Harbour Lights",
    first_air_date: "2024-03-01",
    popularity: 90,
    genres: [{ name: "Drama" }],
    status: "Returning Series",
    seasons: seasons(8, 10),
    last_episode_to_air: episode(2, 4, day(-1)),
    next_episode_to_air: episode(2, 5, day(6)),
    "watch/providers": on("Netflix", "Netflix Standard with Ads"),
    recommendations: { results: [listed(103), listed(102), listed(104, { vote_average: 4 })] },
  },
  102: {
    name: "The Long Winter",
    first_air_date: "2015-10-01",
    popularity: 40,
    genres: [{ name: "Crime" }],
    status: "Ended",
    seasons: seasons(6, 6, 6),
    last_episode_to_air: episode(3, 6, "2019-12-01"),
    "watch/providers": on("Hulu"),
    recommendations: { results: [listed(103)] },
  },
  103: {
    name: "Saltmarsh",
    first_air_date: "2022-01-10",
    popularity: 30,
    genres: [{ name: "Mystery" }],
    status: "Ended",
    seasons: seasons(6),
    last_episode_to_air: episode(1, 6, "2022-02-14"),
    "watch/providers": on("Hulu"),
  },
  104: { name: "Loud Neighbours", first_air_date: "2020-01-01", popularity: 5 },
});
const FILMS = () => ({
  201: {
    title: "Paper Moons",
    release_date: "2023-06-02",
    popularity: 60,
    runtime: 104,
    genres: [{ name: "Romance" }],
    "watch/providers": on("Max"),
    recommendations: { results: [listed(203)] },
  },
  202: {
    title: "Northbound",
    release_date: day(20),
    popularity: 70,
    runtime: 131,
    genres: [{ name: "Adventure" }],
  },
  203: {
    title: "The Clockmaker",
    release_date: "2021-09-10",
    popularity: 20,
    runtime: 98,
    genres: [{ name: "Drama" }],
    "watch/providers": on("Netflix"),
  },
  204: { title: "Nightfall", release_date: "1996-05-01", popularity: 12 },
  205: { title: "Nightfall", release_date: "2018-05-01", popularity: 15 },
});
const all = (): Record<number, object> => ({ ...SHOWS(), ...FILMS() });

function listed(id: number, more: object = {}): object {
  const names: Record<number, object> = {
    102: { name: "The Long Winter", first_air_date: "2015-10-01" },
    103: { name: "Saltmarsh", first_air_date: "2022-01-10" },
    104: { name: "Loud Neighbours", first_air_date: "2020-01-01" },
    203: { title: "The Clockmaker", release_date: "2021-09-10" },
  };
  return { id, ...rated, ...names[id], ...more };
}

/** What it answers, or undefined when it has no such thing. */
export function fakeTmdb(path: string, query: string | null): object | undefined {
  if (path === "/3/authentication") return { success: true };
  if (path === "/3/watch/providers/tv") {
    return {
      results: ["Netflix", "Hulu", "Max", "Netflix Standard with Ads"].map((provider_name, i) => ({
        provider_name,
        display_priorities: { US: i },
      })),
    };
  }
  if (path === "/3/search/multi") {
    const wanted = (query ?? "").toLowerCase();
    const found = Object.entries(all())
      .map(([id, show]) => ({ id: Number(id), ...rated, ...show }) as Record<string, unknown>)
      .filter((show) =>
        String(show.title ?? show.name)
          .toLowerCase()
          .includes(wanted),
      )
      .map((show) => ({ ...show, media_type: show.title ? "movie" : "tv" }))
      .sort(
        (a, b) =>
          Number((b as never as { popularity: number }).popularity) -
          Number((a as never as { popularity: number }).popularity),
      );
    return { results: [...found, { id: 9, media_type: "person", name: "Someone" }] };
  }
  const id = Number(/^\/3\/(?:tv|movie)\/(\d+)$/.exec(path)?.[1]);
  const show = all()[id];
  return show && { id, ...rated, ...show };
}
