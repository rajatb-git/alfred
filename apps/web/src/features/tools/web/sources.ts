import {
  type DeepResearchToolResult,
  type ReadPageToolResult,
  TOOL,
  type WebSearchToolResult,
} from "@alfred/shared";

/** What Alfred knows about a page it found or read: enough for a citation's preview. */
export type KnownSource = {
  url: string;
  title: string;
  host: string;
  detail?: string;
};

const TRACKING = /^(utm_|fbclid$|gclid$|mc_|ref$)/;

/** One spelling per page: no fragment, tracking parameters or trailing slash, and no "www.". */
export function canonicalUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING.test(key)) url.searchParams.delete(key);
    }
    url.hostname = url.hostname.replace(/^www\./, "");
    return url.toString().replace(/\/$/, "");
  } catch {
    return raw;
  }
}

export function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, "");
  } catch {
    return raw;
  }
}

type PartLike = { readonly type: string; readonly toolName?: string; readonly result?: unknown };

/** Every page the message's web tools found or read, keyed by canonical URL. Reading beats finding. */
export function collectSources(parts: readonly PartLike[]): Map<string, KnownSource> {
  const found = new Map<string, KnownSource>();
  const add = (url: string, title: string, detail?: string, strong = false) => {
    if (!url) return;
    const key = canonicalUrl(url);
    const existing = found.get(key);
    if (existing && !strong) return;
    found.set(key, {
      url,
      title: title || existing?.title || hostOf(url),
      host: hostOf(url),
      detail: detail || existing?.detail,
    });
  };
  for (const part of parts) {
    if (part.type !== "tool-call" || !part.result || typeof part.result !== "object") continue;
    if (part.toolName === TOOL.webSearch) {
      for (const hit of (part.result as WebSearchToolResult).results ?? []) {
        add(hit.url, hit.title, hit.snippet);
      }
    } else if (part.toolName === TOOL.readPage) {
      const page = part.result as ReadPageToolResult;
      if (!page.error) add(page.url, page.title ?? "", page.content?.slice(0, 400), true);
    } else if (part.toolName === TOOL.deepResearch) {
      for (const source of (part.result as DeepResearchToolResult).sources ?? []) {
        add(source.url, source.title, source.excerpt, true);
      }
    }
  }
  return found;
}

const CITATION = /\[(\d{1,3})\]\((https?:\/\/[^)\s]+)\)/g;

/** The pages a reply cites as [n](url), in the order they're first cited. */
export function citedUrls(text: string): { n: number; url: string }[] {
  const seen = new Set<string>();
  const out: { n: number; url: string }[] = [];
  for (const match of text.matchAll(CITATION)) {
    const url = match[2]!;
    const key = canonicalUrl(url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ n: Number(match[1]), url });
  }
  return out;
}

/** Whether a markdown link's text is a bare citation number. */
export function isCitationLabel(text: string): boolean {
  return /^\d{1,3}$/.test(text.trim());
}

/** Markdown reduced to readable plain text, for previews. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__|\*|_|`)(.+?)\1/g, "$2")
    .replace(/^[ \t]*[-*+][ \t]+/gm, "• ")
    .replace(/^>\s?/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
