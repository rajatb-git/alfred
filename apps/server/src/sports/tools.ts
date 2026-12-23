import { type SportsResult, TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { readContext } from "../agent/context";
import { registerToolset } from "../agent/toolsets";
import { addDays, isoDate, localParts } from "../lib/zoned-time";
import { live } from "../trips/live";

/** ESPN's own addresses, which need no key. They aren't documented, so they could change. */
const SITE = "https://site.api.espn.com/apis/site/v2/sports";
const SEARCH = "https://site.web.api.espn.com/apis/common/v3/search";

const LEAGUES = {
  nfl: "football/nfl",
  "college football": "football/college-football",
  nba: "basketball/nba",
  wnba: "basketball/wnba",
  "college basketball": "basketball/mens-college-basketball",
  mlb: "baseball/mlb",
  nhl: "hockey/nhl",
  mls: "soccer/usa.1",
  "premier league": "soccer/eng.1",
  "la liga": "soccer/esp.1",
  "champions league": "soccer/uefa.champions",
} as const;

type Side = {
  homeAway: "home" | "away";
  team: { displayName: string };
  score?: string | { displayValue?: string };
  winner?: boolean;
};
type Game = {
  date: string;
  competitions: {
    status?: { type?: { state?: string; shortDetail?: string } };
    competitors: Side[];
  }[];
};
type Team = { id: string; displayName: string; sport: string; league: string; label?: string };

const getJson = async (url: string, keep: number) => JSON.parse(await live(url, keep));

/** A game in one sentence, as small models mix up which score is whose. */
function gameWords({ date, competitions }: Game, timeZone: string): string {
  const [game] = competitions;
  const sides = game?.competitors ?? [];
  const home = sides.find((side) => side.homeAway === "home");
  const away = sides.find((side) => side.homeAway === "away");
  const { state, shortDetail = "" } = game?.status?.type ?? {};
  const isUnset = /TBD/.test(shortDetail);
  const when = new Date(date).toLocaleString("en-US", {
    // Without a time ESPN gives midnight in New York, which is the day before farther west.
    timeZone: isUnset ? "America/New_York" : timeZone,
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(isUnset ? {} : { hour: "numeric", minute: "2-digit" }),
  });
  const score = (side?: Side) =>
    typeof side?.score === "string" ? side.score : (side?.score?.displayValue ?? "?");
  if (!home || !away) return when;
  if (state === "post") {
    const winner = sides.find((side) => side.winner);
    const loser = sides.find((side) => side !== winner);
    // A game that was called off is over too, and has no score.
    if (score(home) === "?")
      return `${when}: ${away.team.displayName} at ${home.team.displayName}, ${shortDetail}`;
    return winner && loser
      ? `${when}: ${winner.team.displayName} beat ${loser.team.displayName} ${score(winner)} to ${score(loser)}`
      : `${when}: ${home.team.displayName} and ${away.team.displayName} drew ${score(home)} to ${score(away)}`;
  }
  if (state === "in") {
    return `Now, ${shortDetail}: ${home.team.displayName} ${score(home)}, ${away.team.displayName} ${score(away)}`;
  }
  return `${when}${isUnset ? ", time not set" : ""}: ${away.team.displayName} at ${home.team.displayName}`;
}

async function teamGames(name: string, league: string | undefined, timeZone: string) {
  const query = new URLSearchParams({ query: name, type: "team", limit: "10" });
  const { items = [] } = (await getJson(`${SEARCH}?${query}`, 86_400)) as { items?: Team[] };
  const path = league && LEAGUES[league as keyof typeof LEAGUES];
  const teams = path ? items.filter((t) => `${t.sport}/${t.league}` === path) : items;
  const [team] = teams;
  if (!team) return { error: `There's no team called ${name}. Ask which one they mean.` };

  const url = `${SITE}/${team.sport}/${team.league}/teams/${team.id}/schedule`;
  const schedule = await getJson(url, 60);
  let games = (schedule.events ?? []) as Game[];
  // For soccer, what's still to come is asked for on its own.
  if (team.sport === "soccer") {
    games = [...games, ...((await getJson(`${url}?fixture=true`, 600)).events ?? [])];
  }
  games.sort((a, b) => a.date.localeCompare(b.date));
  const state = (game: Game) => game.competitions[0]?.status?.type?.state;
  const past = games.filter((game) => state(game) === "post").slice(-3);
  const playing = games.filter((game) => state(game) === "in");
  const next = games.filter((game) => state(game) === "pre").slice(0, 3);
  const record = schedule.team?.recordSummary;
  const others = teams.slice(1, 4).map((t) => `${t.displayName} (${t.label ?? t.league})`);
  return {
    title: `${team.displayName}${team.label ? `, ${team.label}` : ""}${record ? `, ${record} this season` : ""}`,
    games: [
      ...playing.map((game) => gameWords(game, timeZone)),
      ...past.reverse().map((game) => `Played ${gameWords(game, timeZone)}`),
      ...next.map((game) => `Coming up ${gameWords(game, timeZone)}`),
    ],
    ...(others.length ? { note: `Other teams by that name: ${others.join("; ")}.` } : {}),
  };
}

export const sportsTool = createTool({
  id: TOOL.sports,
  description:
    "Scores and schedules: a team's last results, a game that's on, and its next games, or all of a league's games on a day.",
  inputSchema: z.object({
    team: z.string().max(60).optional().describe("A team's name, such as Cubs"),
    league: z
      .enum(Object.keys(LEAGUES) as [string, ...string[]])
      .optional()
      .describe("Only when they name the league"),
    day: z
      .enum(["yesterday", "today", "tomorrow"])
      .optional()
      .describe("For a whole league. Leave out for today"),
  }),
  execute: async ({ team, league, day }, { requestContext }): Promise<SportsResult> => {
    const { timezone } = readContext(requestContext);
    try {
      if (team) return await teamGames(team, league, timezone);
      if (!league) return { error: "Ask which team or league they mean." };
      const shift = { yesterday: -1, today: 0, tomorrow: 1 }[day ?? "today"];
      const date = isoDate(addDays(localParts(Date.now(), timezone), shift));
      const path = LEAGUES[league as keyof typeof LEAGUES];
      const { events = [] } = await getJson(
        `${SITE}/${path}/scoreboard?dates=${date.replace(/-/g, "")}`,
        60,
      );
      const title = `${league.length <= 4 ? league.toUpperCase() : league} on ${date}`;
      const games = (events as Game[]).slice(0, 20).map((game) => gameWords(game, timezone));
      return games.length ? { title, games } : { title, note: "There are no games that day." };
    } catch {
      return { error: "The scores can't be reached just now." };
    }
  },
});

registerToolset({
  id: "sports",
  summary: "sports scores and schedules: did a team win, who's playing, when the next game is",
  describe: () =>
    "sports_scores: with a team's name alone it takes the best-known one, so don't ask which sport. Give the score and the day as it has them. Never answer a score from what you remember.",
  tools: () => ({ [TOOL.sports]: sportsTool }),
});
