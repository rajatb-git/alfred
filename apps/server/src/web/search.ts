import type { SearchProviderStatus } from "@alfred/shared";
import type { Config } from "../config";
import { brave } from "./providers/brave";
import { searxng } from "./providers/searxng";
import { tavily } from "./providers/tavily";
import { wikipedia } from "./providers/wikipedia";
import type { SearchProvider, SearchResult } from "./types";

/** Tavily, then Brave, then SearXNG, whichever is configured first; Wikipedia otherwise. */
export function pickProvider(config: Config): SearchProvider {
  if (config.tavilyApiKey) return tavily(config.tavilyApiKey);
  if (config.braveApiKey) return brave(config.braveApiKey);
  if (config.searxngUrl) return searxng(config.searxngUrl);
  return wikipedia();
}

export function searchStatus(config: Config): SearchProviderStatus {
  if (config.tavilyApiKey) return { provider: "tavily", configured: true };
  if (config.braveApiKey) return { provider: "brave", configured: true };
  if (config.searxngUrl) return { provider: "searxng", configured: true, url: config.searxngUrl };
  return { provider: "wikipedia", configured: false };
}

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; results: SearchResult[] }>();

export function clearSearchCache(): void {
  cache.clear();
}

/** Drops tracking parameters and fragments, so the same page found twice counts once. */
export function canonicalUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|mc_|ref$|ref_src)/i.test(key)) url.searchParams.delete(key);
    }
    return url.toString().replace(/\/$/, "");
  } catch {
    return raw;
  }
}

export async function webSearch(
  config: Config,
  query: string,
  options: { count?: number; signal?: AbortSignal; provider?: SearchProvider } = {},
): Promise<SearchResult[]> {
  const count = options.count ?? 8;
  const provider = options.provider ?? pickProvider(config);
  const key = `${provider.id}:${count}:${query.trim().toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.results;
  const raw = await provider.search(query, { count, signal: options.signal });
  const seen = new Set<string>();
  const results = raw.filter((r) => {
    const id = canonicalUrl(r.url);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  cache.set(key, { at: Date.now(), results });
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return results;
}
