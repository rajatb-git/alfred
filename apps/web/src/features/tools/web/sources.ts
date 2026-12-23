import {
  type DeepResearchToolResult,
  type ReadPageToolResult,
  TOOL,
  type WebSearchToolResult,
} from "@alfred/shared";

/** What Alfred knows about a page it found or read: enough for a citation's preview. */
type KnownSource = {
  url: string;
  title: string;
  host: string;
  detail?: string;
  /** The number the tool gave it, which a reply cites it by. */
  n?: number;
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
  const add = (url: string, title: string, detail?: string, strong = false, n?: number) => {
    if (!url) return;
    const key = canonicalUrl(url);
    const existing = found.get(key);
    if (existing && !strong) return;
    found.set(key, {
      url,
      title: title || existing?.title || hostOf(url),
      host: hostOf(url),
      detail: detail || existing?.detail,
      n: n ?? existing?.n,
    });
  };
  for (const part of parts) {
    if (part.type !== "tool-call" || !part.result || typeof part.result !== "object") continue;
    if (part.toolName === TOOL.webSearch) {
      for (const hit of (part.result as WebSearchToolResult).results ?? []) {
        add(hit.url, hit.title, hit.snippet, false, hit.n);
      }
    } else if (part.toolName === TOOL.readPage) {
      const page = part.result as ReadPageToolResult;
      if (!page.error) add(page.url, page.title ?? "", page.content?.slice(0, 400), true);
    } else if (part.toolName === TOOL.deepResearch) {
      for (const source of (part.result as DeepResearchToolResult).sources ?? []) {
        add(source.url, source.title, source.excerpt, true, source.n);
      }
    }
  }
  return found;
}

const LINK = /(?<!!)\[([^\]\n]{0,40})\]\(([^)\s]+)\)/g;

/** The pages a reply cites, in the order they're first cited. */
export function citedUrls(
  text: string,
  sources: Map<string, KnownSource> = new Map(),
): { n: number; url: string }[] {
  const seen = new Set<string>();
  const out: { n: number; url: string }[] = [];
  for (const match of text.matchAll(LINK)) {
    const citation = citationOf(match[2], match[1]!, sources);
    if (!citation || citation === "broken" || citation === "unsourced") continue;
    const key = canonicalUrl(citation.href);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ n: Number(citation.n), url: citation.href });
  }
  return out;
}

/** Whether a markdown link's text is a bare citation number. */
export function isCitationLabel(text: string): boolean {
  return /^\d{1,3}$/.test(text.trim());
}

/**
 * What a markdown link in a reply cites: a proper [2](url), and the slips small models make,
 * [n](url) for a page the tools found and [n](2) or [2](2) for source 2. "broken" is a citation
 * that names no source, to leave out; "unsourced" is a numbered link to a page no tool returned,
 * which the model made up, shown as a plain link; undefined is an ordinary link.
 */
export function citationOf(
  href: string | undefined,
  label: string,
  sources: Map<string, KnownSource>,
): { n: string; href: string } | "broken" | "unsourced" | undefined {
  if (!href) return undefined;
  const text = label.trim();
  if (/^https?:\/\//.test(href)) {
    const known = sources.get(canonicalUrl(href));
    if (isCitationLabel(text)) return known ? { n: text, href } : "unsourced";
    return text === "n" && known?.n ? { n: String(known.n), href } : undefined;
  }
  if (!/^\d{1,3}$/.test(href)) return undefined;
  const numbered = [...sources.values()].findLast((source) => source.n === Number(href));
  return numbered ? { n: href, href: numbered.url } : "broken";
}

const REPEATED_CITATION = /(\[(?:\d{1,3}|n)\]\([^)\s]+\))(?:\s*\1)+/g;

/** One citation where a reply repeats the same one back to back, as in "[1](url) [1](url)" or with n. */
export function tidyCitations(text: string): string {
  return text.replace(REPEATED_CITATION, "$1");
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
