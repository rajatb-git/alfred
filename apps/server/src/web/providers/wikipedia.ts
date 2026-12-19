import { apiFetch } from "../http";
import { SearchError, type SearchProvider, type SearchResult, stripTags } from "../types";

type WikipediaResponse = {
  query?: { search?: { title: string; snippet?: string; timestamp?: string }[] };
};

export function mapWikipedia(body: WikipediaResponse, lang = "en"): SearchResult[] {
  return (body.query?.search ?? []).map((r) => ({
    title: r.title,
    url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, "_"))}`,
    snippet: stripTags(r.snippet ?? ""),
    engine: "wikipedia",
    ...(r.timestamp ? { publishedAt: r.timestamp } : {}),
  }));
}

/**
 * Used when no search engine is set up: Wikipedia's public API needs no key, so Alfred can look
 * things up from the first day, though only in Wikipedia.
 */
export const wikipedia = (lang = "en"): SearchProvider => ({
  id: "wikipedia",
  async search(query, { count, signal }) {
    const results = await searchOnce(lang, query, count, signal);
    if (results.length) return results;
    // Wikipedia needs every word to match, so a long query often finds nothing: retry with fewer.
    const shorter = query
      .split(/\s+/)
      .filter((w) => w.length > 3)
      .slice(0, 3)
      .join(" ");
    return shorter && shorter !== query ? searchOnce(lang, shorter, count, signal) : results;
  },
});

async function searchOnce(lang: string, query: string, count: number, signal?: AbortSignal) {
  const url = new URL(`https://${lang}.wikipedia.org/w/api.php`);
  url.searchParams.set("action", "query");
  url.searchParams.set("list", "search");
  url.searchParams.set("srsearch", query);
  url.searchParams.set("srlimit", String(Math.min(count, 20)));
  url.searchParams.set("srprop", "snippet|timestamp");
  url.searchParams.set("format", "json");
  url.searchParams.set("utf8", "1");
  const res = await apiFetch(url.toString(), {
    signal,
    headers: {
      accept: "application/json",
      "user-agent": "Alfred/0.1 (self-hosted personal assistant)",
    },
  });
  if (!res.ok) throw new SearchError(`Wikipedia answered ${res.status}.`);
  return mapWikipedia((await res.json()) as WikipediaResponse, lang);
}
