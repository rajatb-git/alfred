import { TOOL } from "@alfred/shared";
import { describe, expect, it } from "vitest";
import { canonicalUrl, citedUrls, collectSources, isCitationLabel, plainText } from "./sources";

describe("web sources", () => {
  it("spells each page one way", () => {
    expect(canonicalUrl("https://www.example.com/a/?utm_source=x&id=2#top")).toBe(
      "https://example.com/a/?id=2",
    );
    expect(canonicalUrl("https://example.com/a/")).toBe("https://example.com/a");
  });

  it("collects sources from every web tool, preferring pages that were read", () => {
    const parts = [
      { type: "text" },
      {
        type: "tool-call",
        toolName: TOOL.webSearch,
        result: {
          query: "q",
          results: [
            { n: 1, title: "Found", url: "https://a.example/page", snippet: "snippet a" },
            { n: 2, title: "Other", url: "https://b.example/", snippet: "snippet b" },
          ],
          sources: [],
        },
      },
      {
        type: "tool-call",
        toolName: TOOL.readPage,
        result: {
          url: "https://a.example/page#x",
          title: "Read title",
          content: "Full text",
          sources: [],
        },
      },
      {
        type: "tool-call",
        toolName: TOOL.readPage,
        result: { url: "https://c.example", error: "404", sources: [] },
      },
    ];
    const sources = collectSources(parts);
    expect(sources.size).toBe(2);
    expect(sources.get("https://a.example/page")).toMatchObject({
      title: "Read title",
      detail: "Full text",
      host: "a.example",
    });
    expect(sources.get("https://b.example")).toMatchObject({ title: "Other", detail: "snippet b" });
  });

  it("finds citations in order, once each", () => {
    const text =
      "Feed it daily [1](https://a.example/x). Keep it warm [2](https://b.example/) and fed [1](https://a.example/x#y). A [link](https://c.example) isn't one.";
    expect(citedUrls(text)).toEqual([
      { n: 1, url: "https://a.example/x" },
      { n: 2, url: "https://b.example/" },
    ]);
    expect(isCitationLabel(" 12 ")).toBe(true);
    expect(isCitationLabel("link")).toBe(false);
  });

  it("turns markdown into preview text", () => {
    expect(
      plainText(
        "## Title\n\nA **bold** [link](https://x.example) and `code`.\n\n\n\n- item\n> quote",
      ),
    ).toBe("Title\n\nA bold link and code.\n\n• item\nquote");
  });
});
