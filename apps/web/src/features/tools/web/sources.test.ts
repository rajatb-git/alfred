import { TOOL } from "@alfred/shared";
import { describe, expect, it } from "vitest";
import {
  canonicalUrl,
  citationOf,
  citedUrls,
  collectSources,
  isCitationLabel,
  plainText,
  tidyCitations,
} from "./sources";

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
    const found = new Map(
      ["https://a.example/x", "https://b.example/"].map((url, i) => [
        canonicalUrl(url),
        { url, title: url, host: url, n: i + 1 },
      ]),
    );
    expect(citedUrls(text, found)).toEqual([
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

  describe("citations a small model gets wrong", () => {
    const sources = collectSources([
      {
        type: "tool-call",
        toolName: TOOL.webSearch,
        result: {
          query: "q",
          results: [
            { n: 1, title: "One", url: "https://a.example/one", snippet: "" },
            { n: 2, title: "Two", url: "https://b.example/two", snippet: "" },
          ],
          sources: [],
        },
      },
    ]);

    it("keeps a proper citation as it is", () => {
      expect(citationOf("https://a.example/one", "1", sources)).toEqual({
        n: "1",
        href: "https://a.example/one",
      });
    });

    it("numbers [n](url) from the search result it links to", () => {
      expect(citationOf("https://b.example/two", "n", sources)).toEqual({
        n: "2",
        href: "https://b.example/two",
      });
    });

    it("turns [n](2) and [2](2) into a citation of source 2", () => {
      const two = { n: "2", href: "https://b.example/two" };
      expect(citationOf("2", "n", sources)).toEqual(two);
      expect(citationOf("2", "2", sources)).toEqual(two);
    });

    it("shows a numbered link to a page no tool returned as a plain link, not a source", () => {
      expect(citationOf("https://made-up.example/story", "3", sources)).toBe("unsourced");
      expect(citedUrls("See [3](https://made-up.example/story).", sources)).toEqual([]);
    });

    it("leaves ordinary links alone, and drops a number that names no source", () => {
      expect(citationOf("https://b.example/two", "the second page", sources)).toBeUndefined();
      expect(citationOf("https://elsewhere.example/", "n", sources)).toBeUndefined();
      expect(citationOf("7", "7", sources)).toBe("broken");
    });

    it("lists the pages a sloppy reply cites, once each", () => {
      const text =
        "A [n](https://a.example/one), B [n](2), C [1](https://a.example/one), D [n](9).";
      expect(citedUrls(text, sources)).toEqual([
        { n: 1, url: "https://a.example/one" },
        { n: 2, url: "https://b.example/two" },
      ]);
    });

    it("cites a page once where the reply repeats it back to back", () => {
      expect(tidyCitations("Warm [1](https://a.example/one) [1](https://a.example/one), ok.")).toBe(
        "Warm [1](https://a.example/one), ok.",
      );
      expect(tidyCitations("Warm [n](https://a.example/one) [n](https://a.example/one).")).toBe(
        "Warm [n](https://a.example/one).",
      );
      expect(tidyCitations("A [1](https://a.example/one), [2](https://b.example/two).")).toBe(
        "A [1](https://a.example/one), [2](https://b.example/two).",
      );
    });
  });
});
