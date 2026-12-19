import { apiFetch } from "../http";
import { SearchError, type SearchProvider } from "../types";

type TavilyResponse = {
  results?: { title: string; url: string; content?: string; published_date?: string }[];
};

export const tavily = (apiKey: string): SearchProvider => ({
  id: "tavily",
  async search(query, { count, signal }) {
    const res = await apiFetch("https://api.tavily.com/search", {
      method: "POST",
      signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ query, max_results: Math.min(count, 20), search_depth: "basic" }),
    });
    if (res.status === 401 || res.status === 403)
      throw new SearchError("The Tavily API key was refused.");
    if (res.status === 429 || res.status === 432) {
      throw new SearchError("Tavily's search limit was reached. Try again later.");
    }
    if (!res.ok) throw new SearchError(`Tavily answered ${res.status}.`);
    const body = (await res.json()) as TavilyResponse;
    return (body.results ?? []).slice(0, count).map((r) => ({
      title: r.title,
      url: r.url,
      snippet: (r.content ?? "").replace(/\s+/g, " ").trim().slice(0, 400),
      engine: "tavily",
      ...(r.published_date ? { publishedAt: r.published_date } : {}),
    }));
  },
});
