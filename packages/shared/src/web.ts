/** What the web tools return. The server builds these and the web app's tool cards read them. */

export type WebSourceRef = { url: string; title: string };

export type WebSearchHit = {
  n: number;
  title: string;
  url: string;
  snippet: string;
  engine?: string;
  publishedAt?: string;
};

export type WebSearchToolResult = {
  query: string;
  provider?: "searxng" | "brave" | "tavily" | "wikipedia";
  note?: string;
  error?: string;
  results: WebSearchHit[];
  sources: WebSourceRef[];
};

export type ReadPageToolResult = {
  url: string;
  title?: string;
  byline?: string;
  siteName?: string;
  publishedAt?: string;
  content?: string;
  truncated?: boolean;
  totalChars?: number;
  error?: string;
  sources: WebSourceRef[];
};

/** How a message from /research or the welcome screen's research suggestion starts. */
export const RESEARCH_PROMPT = "Research this and cite your sources: ";

export type ResearchSource = { n: number; title: string; url: string; excerpt: string };

export type DeepResearchToolResult = {
  question: string;
  queries?: string[];
  sources: ResearchSource[];
  failed?: { url: string; reason: string }[];
  note?: string;
  error?: string;
};
