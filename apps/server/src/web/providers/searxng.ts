import { apiFetch } from "../http";
import { SearchError, type SearchProvider, type SearchResult, stripTags } from "../types";

type SearxResponse = {
  results?: {
    title?: string;
    url?: string;
    content?: string;
    engine?: string;
    publishedDate?: string | null;
  }[];
};

export function mapSearxng(body: SearxResponse, count: number): SearchResult[] {
  return (body.results ?? [])
    .filter((r) => r.url && r.title)
    .slice(0, count)
    .map((r) => ({
      title: stripTags(r.title!),
      url: r.url!,
      snippet: stripTags(r.content ?? ""),
      ...(r.engine ? { engine: r.engine } : {}),
      ...(r.publishedDate ? { publishedAt: r.publishedDate } : {}),
    }));
}

export const searxng = (baseUrl: string): SearchProvider => ({
  id: "searxng",
  async search(query, { count, signal }) {
    const url = new URL("search", `${baseUrl.replace(/\/+$/, "")}/`);
    url.searchParams.set("q", query);
    url.searchParams.set("format", "json");
    url.searchParams.set("safesearch", "1");
    const res = await apiFetch(url.toString(), { signal, headers: { accept: "application/json" } });
    if (res.status === 403) {
      throw new SearchError(
        "SearXNG refused JSON. Add `json` to search.formats in its settings.yml.",
      );
    }
    if (!res.ok) throw new SearchError(`SearXNG answered ${res.status}.`);
    return mapSearxng((await res.json()) as SearxResponse, count);
  },
});
