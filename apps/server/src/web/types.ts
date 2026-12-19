export type SearchResult = {
  title: string;
  url: string;
  snippet: string;
  engine?: string;
  publishedAt?: string;
};

export type SearchOptions = { count: number; signal?: AbortSignal };

export type SearchProvider = {
  id: "searxng" | "brave" | "tavily" | "wikipedia";
  search: (query: string, options: SearchOptions) => Promise<SearchResult[]>;
};

export class SearchError extends Error {
  override name = "SearchError";
}

export const stripTags = (html: string): string =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
