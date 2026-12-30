import {
  SHOW_RATINGS,
  SHOW_STATUSES,
  type ShowFound,
  type ShowSuggestResult,
  type ShowsListResult,
  type ShowUpdateResult,
  TOOL,
} from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { readContext } from "../agent/context";
import { registerToolset } from "../agent/toolsets";
import { todayIn } from "../manuals/upkeep";
import { services } from "../services";
import { showSettings } from "./settings";
import { allShows, changeShow, idOf, listShows, removeShow, viewOf } from "./store";
import { suggestShows } from "./suggest";
import { searchShows } from "./tmdb";

const kindInput = z.enum(["film", "series"]).optional();

export const showsListTool = createTool({
  id: TOOL.showsList,
  description:
    "The films and series the owner watches, wants to watch or has seen: which episode is next, when more comes, and which streaming service has it.",
  inputSchema: z.object({
    status: z.enum(SHOW_STATUSES).optional().describe("Leave out for all of them"),
  }),
  execute: async ({ status }, { requestContext }): Promise<ShowsListResult> => {
    const shows = await listShows(services().db, todayIn(readContext(requestContext).timezone));
    return { shows: shows.filter((show) => !status || show.status === status).slice(0, 40) };
  },
});

const bare = (title: string) =>
  title
    .toLowerCase()
    .replace(/^the /, "")
    .replace(/[^\p{L}\p{N}]/gu, "");

/** The one they mean: from their own list first, then from TMDB. Several when it isn't clear. */
async function meant(
  title: string,
  kind: "film" | "series" | undefined,
  year: number | undefined,
): Promise<ShowFound[]> {
  const { db } = services();
  const fits = (found: ShowFound) =>
    (!kind || found.kind === kind) && (!year || found.year === year);
  const own = (await allShows(db))
    .map(({ show }) => show)
    .filter((show) => bare(show.title) === bare(title) && fits(show));
  if (own.length) return own;
  const found = (await searchShows(db, title)).filter(fits);
  const named = found.filter((one) => bare(one.title) === bare(title));
  const [first, second] = named.sort((a, b) => b.popularity - a.popularity);
  // There's nearly always an old film nobody knows with the same name.
  if (first && (!second || first.popularity > 5 * second.popularity)) return [first];
  return named.length ? named : found.slice(0, 5);
}

export const showsUpdateTool = createTool({
  id: TOOL.showsUpdate,
  description:
    "Write down what the owner says about a film or series: that they want to see it, are watching it, how far they are, that they finished or stopped it, or what they thought of it. It's added when it isn't on their list yet.",
  inputSchema: z.object({
    title: z.string().trim().min(1).max(120).describe("Only its name"),
    kind: kindInput.describe("Only when they said which it is"),
    year: z.number().int().optional().describe("Only when they said it, or to tell two apart"),
    status: z
      .enum([...SHOW_STATUSES, "remove"])
      .optional()
      .describe("watched when they finished it, remove to take it off the list"),
    season: z.number().int().optional().describe("The last season they've seen something of"),
    episode: z
      .number()
      .int()
      .optional()
      .describe("The last episode they saw. Leave out when they finished the season"),
    rating: z.enum(SHOW_RATINGS).optional().describe("Only when they said what they thought"),
  }),
  execute: async (
    { title, kind, year, status, season, episode, rating },
    { requestContext },
  ): Promise<ShowUpdateResult> => {
    const { db } = services();
    const today = todayIn(readContext(requestContext).timezone);
    try {
      const [found, ...others] = await meant(title, kind, year);
      if (!found) return { error: `There's no film or series called ${title}. Ask for its name.` };
      if (others.length || bare(found.title) !== bare(title)) {
        return {
          choices: [found, ...others].map(({ kind, tmdbId, title, year }) => ({
            kind,
            tmdbId,
            title,
            year,
          })),
          error: "Nothing is written down yet. Ask which of these they mean, then call this again.",
        };
      }
      if (status === "remove") {
        await removeShow(db, idOf(found));
        return { removed: found.title };
      }
      if (episode && !season) return { error: "Ask which season that episode is in." };
      const seen = season ? { season, episode } : undefined;
      const { services: theirs } = await showSettings(db);
      const changed = await changeShow(db, found, { status, rating, seen }, today, theirs);
      if ("problem" in changed) return { error: `${changed.problem} Ask what they've seen.` };
      return { show: viewOf(changed, today) };
    } catch (error) {
      return { error: (error as Error).message };
    }
  },
});

export const showsSuggestTool = createTool({
  id: TOOL.showsSuggest,
  description:
    "Films and series the owner may like, from what they loved, with why, how long and where. Also when they ask what to watch tonight. None of these have they seen.",
  inputSchema: z.object({
    kind: kindInput,
    max_minutes: z
      .number()
      .int()
      .optional()
      .describe("Only when they said how much time they have"),
  }),
  execute: async ({ kind, max_minutes }): Promise<ShowSuggestResult> => {
    try {
      const suggestions = (await suggestShows(services().db)).filter(
        (one) =>
          (!kind || one.kind === kind) &&
          (!max_minutes || !one.minutes || one.minutes <= max_minutes),
      );
      if (suggestions.length) return { suggestions };
      return {
        error:
          "There's nothing to go by yet. Ask for a few films or series they loved, and write those down with shows_update.",
      };
    } catch (error) {
      return { error: (error as Error).message };
    }
  },
});

registerToolset({
  id: "shows",
  // The examples, as small models otherwise only say that they've noted it.
  summary:
    "films and series (movies and TV): writing down what the owner watches, as in 'we finished season 2 of The Bear, loved it' or 'I want to see Dune'; which episode is next, when a new season comes, where it streams, and what to watch tonight",
  describe: () =>
    "shows_*: the owner's own list of films and series. When they say they saw, finished, started, stopped or want to see one, call shows_update; it isn't written down until you do. In shows_list, says has where they are in words: use it, and don't count episodes or days yourself. For what to watch tonight, look at shows_list for what's waiting first, then shows_suggest: give two or three with why, and never one from your own memory without saying you haven't checked it. Never tell what happens in a story beyond what they've seen.",
  words: /\b(tv shows?|episodes?|movies?|watchlist|binge)\b/i,
  tools: async () =>
    (await showSettings(services().db)).key
      ? {
          [TOOL.showsList]: showsListTool,
          [TOOL.showsUpdate]: showsUpdateTool,
          [TOOL.showsSuggest]: showsSuggestTool,
        }
      : {},
});
