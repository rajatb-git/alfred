export type ShowKind = "film" | "series";
/** Where the owner is with it. */
export const SHOW_STATUSES = ["want", "watching", "watched", "stopped"] as const;
export type ShowStatus = (typeof SHOW_STATUSES)[number];
export const SHOW_RATINGS = ["loved", "liked", "disliked"] as const;
export type ShowRating = (typeof SHOW_RATINGS)[number];

export type Episode = { season: number; episode: number };
export type DatedEpisode = Episode & { title?: string; airs: string };

/** A film or series as TMDB lists it, before it's looked at closely. */
export type ShowFound = {
  kind: ShowKind;
  tmdbId: number;
  title: string;
  year?: number;
  /** The end of its address at TMDB. */
  poster?: string;
  overview?: string;
};

/** What TMDB knows of it. Looked up again each day while there can be news. */
export type ShowFacts = {
  genres: string[];
  minutes?: number;
  /** The streaming services that have it where the owner lives. */
  services: string[];
  /** A series that's over, by its own end or because it was cancelled. */
  over?: "ended" | "cancelled";
  /** How many episodes each season has or will have, without the specials. */
  seasons: { number: number; episodes: number }[];
  /** The newest episode that's out, and the next one with a date. */
  last?: DatedEpisode;
  next?: DatedEpisode;
  /** The day a film comes out, and the day it can be watched at home. */
  out?: string;
  home?: string;
};

export type ShowRecord = ShowFound & {
  id: string;
  status: ShowStatus;
  rating?: ShowRating;
  /** The last episode the owner has seen. */
  seen?: Episode;
  facts: ShowFacts;
  addedAt: string;
};

/** With where the owner is in words, and how many episodes are out that they haven't seen. */
export type ShowView = ShowRecord & { says: string; waiting: number; upNext?: Episode };

export type ShowSuggestion = ShowFound & {
  id: string;
  /** "Because you loved Severance." */
  why: string;
  genres: string[];
  minutes?: number;
  services: string[];
  /** It's on a service the owner has. */
  isOnTheirs: boolean;
};

export type ShowsState = {
  connected: boolean;
  /** Whether news of them is notified. */
  notify: boolean;
  /** The streaming services the owner has. */
  services: string[];
  shows: ShowView[];
  /** What went wrong with the last look, if it did. */
  error?: string;
};

export type ShowsListResult = { shows?: ShowView[]; error?: string };
export type ShowUpdateResult = {
  show?: ShowView;
  removed?: string;
  /** More than one fits, so the owner has to say which. */
  choices?: ShowFound[];
  error?: string;
};
export type ShowSuggestResult = { suggestions?: ShowSuggestion[]; error?: string };
