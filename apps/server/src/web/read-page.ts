import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { extractText, htmlToMarkdown } from "../uploads/extract";
import { FetchError, safeFetch } from "./http";
import type { Lookup } from "./ssrf";
import { readVideo, videoIdOf } from "./youtube";

type ReadPageResult = {
  url: string;
  title: string;
  byline?: string;
  siteName?: string;
  publishedAt?: string;
  content: string;
  truncated: boolean;
  totalChars: number;
};

function charsetOf(contentType: string, head: string): string {
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  return (fromHeader ?? fromMeta ?? "utf-8").toLowerCase();
}

function decode(body: Buffer, contentType: string): string {
  const charset = charsetOf(contentType, body.subarray(0, 2048).toString("latin1"));
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

/** Makes links absolute and drops images, so the markdown is short and its links work. */
function tidyHtml(html: string, baseUrl: string): string {
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  for (const link of document.querySelectorAll("a[href]")) {
    try {
      link.setAttribute("href", new URL(link.getAttribute("href")!, baseUrl).toString());
    } catch {
      link.removeAttribute("href");
    }
  }
  for (const node of document.querySelectorAll(
    "img, picture, svg, video, audio, iframe, figure > figcaption:empty",
  )) {
    node.remove();
  }
  return document.body.innerHTML;
}

/** Cuts at a paragraph break near the limit rather than mid-sentence. */
export function truncateText(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  const cut = text.lastIndexOf("\n\n", maxChars);
  return { text: text.slice(0, cut > maxChars * 0.6 ? cut : maxChars).trimEnd(), truncated: true };
}

/** The article's own headline beats the page title, which usually carries the site name. */
function pickTitle(
  document: ReturnType<typeof parseHTML>["document"],
  readable: string | undefined,
  fallback: string,
): string {
  const headline = document
    .querySelector("article h1, main h1, [role=main] h1")
    ?.textContent?.trim();
  if (headline && headline.length > 3 && headline.length < 200) return headline;
  const title = (readable || fallback).trim();
  return title.replace(/\s+[|·–—-]\s+[^|·–—-]{2,40}$/, "").trim() || title;
}

/** Removes link debris that costs tokens and says nothing: empty links and footnote markers. */
export function cleanMarkdown(markdown: string): string {
  return markdown
    .replace(/\[\s*\]\([^)]*\)/g, "")
    .replace(/\]\((\S+) "[^"]*"\)/g, "]($1)")
    .replace(/\[\\\[(?:\d+|[a-z]|note \d+|citation needed)\\\]\]\([^)]*\)/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Page furniture that Readability sometimes keeps: footnote markers, edit links, info and nav boxes.
const NOISE =
  "sup.reference, .mw-editsection, .navbox, .infobox, .sidebar, table.metadata, .reflist, .hatnote, [role=navigation], [aria-hidden=true]";

export function articleFromHtml(
  html: string,
  url: string,
): Omit<ReadPageResult, "truncated" | "totalChars"> {
  const { document } = parseHTML(html);
  for (const node of document.querySelectorAll(NOISE)) node.remove();
  const fallbackTitle = document.querySelector("title")?.textContent?.trim() ?? url;
  const title = pickTitle(document, undefined, fallbackTitle);
  let article: ReturnType<Readability["parse"]> = null;
  try {
    article = new Readability(document as unknown as Document, { charThreshold: 200 }).parse();
  } catch {
    article = null;
  }
  if (article?.content) {
    return {
      url,
      title:
        title !== fallbackTitle
          ? title
          : pickTitle(document, article.title ?? undefined, fallbackTitle),
      ...(article.byline ? { byline: article.byline.trim() } : {}),
      ...(article.siteName ? { siteName: article.siteName.trim() } : {}),
      ...(article.publishedTime ? { publishedAt: article.publishedTime } : {}),
      content: cleanMarkdown(htmlToMarkdown(tidyHtml(article.content, url))),
    };
  }
  const { document: whole } = parseHTML(html);
  for (const node of whole.querySelectorAll("script, style, noscript, nav, header, footer, form")) {
    node.remove();
  }
  return {
    url,
    title: fallbackTitle,
    content: cleanMarkdown(htmlToMarkdown(tidyHtml(whole.body?.innerHTML ?? "", url))),
  };
}

export async function readPage(
  url: string,
  options: { maxChars?: number; signal?: AbortSignal; lookup?: Lookup } = {},
): Promise<ReadPageResult> {
  const maxChars = options.maxChars ?? 12_000;
  const video = videoIdOf(url);
  if (video) {
    const about = await readVideo(video);
    return { ...about, truncated: false, totalChars: about.content.length };
  }
  const page = await safeFetch(url, { signal: options.signal, lookup: options.lookup });
  if (page.status === 404) throw new FetchError("That page doesn't exist (404).");
  if (page.status === 401 || page.status === 403) {
    throw new FetchError("That site refused to let Alfred read the page.");
  }
  if (page.status >= 400)
    throw new FetchError(`That site answered with an error (${page.status}).`);

  let result: Omit<ReadPageResult, "truncated" | "totalChars">;
  const type = page.contentType;
  if (type.includes("pdf") || page.body.subarray(0, 5).toString() === "%PDF-") {
    const extracted = await extractText(page.body, "application/pdf", "page.pdf");
    result = {
      url: page.url,
      title: new URL(page.url).pathname.split("/").pop() || page.url,
      content: extracted.text,
    };
  } else if (type.includes("html") || type === "" || type.includes("xml+xhtml")) {
    result = articleFromHtml(decode(page.body, type), page.url);
  } else if (type.startsWith("text/") || type.includes("json") || type.includes("xml")) {
    result = { url: page.url, title: page.url, content: decode(page.body, type) };
  } else {
    throw new FetchError(`Alfred can't read this kind of file (${type.split(";")[0]}).`);
  }
  const { text, truncated } = truncateText(result.content, maxChars);
  return {
    ...result,
    content: text,
    truncated: truncated || page.truncated,
    totalChars: result.content.length,
  };
}
