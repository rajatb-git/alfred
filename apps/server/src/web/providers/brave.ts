import { apiFetch } from "../http";
import { SearchError, type SearchProvider, stripTags } from "../types";

type BraveResponse = {
  web?: { results?: { title: string; url: string; description?: string; page_age?: string }[] };
};

export const brave = (apiKey: string): SearchProvider => ({
  id: "brave",
  async search(query, { count, signal }) {
    const url = new URL("https://api.search.brave.com/res/v1/web/search");
    url.searchParams.set("q", query);
    url.searchParams.set("count", String(Math.min(count, 20)));
    const res = await apiFetch(url.toString(), {
      signal,
      headers: { accept: "application/json", "x-subscription-token": apiKey },
    });
    if (res.status === 401 || res.status === 403)
      throw new SearchError("The Brave API key was refused.");
    if (res.status === 429)
      throw new SearchError("Brave's search limit was reached. Try again later.");
    if (!res.ok) throw new SearchError(`Brave answered ${res.status}.`);
    const body = (await res.json()) as BraveResponse;
    return (body.web?.results ?? []).slice(0, count).map((r) => ({
      title: stripTags(r.title),
      url: r.url,
      snippet: stripTags(r.description ?? ""),
      engine: "brave",
      ...(r.page_age ? { publishedAt: r.page_age } : {}),
    }));
  },
});
