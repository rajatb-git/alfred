import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../config";
import { setModelOverride } from "../models/registry";
import { scriptedModel } from "../testing/mock-model";
import { deepResearch, parseQueries, selectExcerpt } from "./deep-research";
import { mapSearxng } from "./providers/searxng";
import { mapWikipedia } from "./providers/wikipedia";
import { articleFromHtml, cleanMarkdown, truncateText } from "./read-page";
import { canonicalUrl } from "./search";
import { assertPublicUrl, isPrivateAddress, type Lookup, SsrfError } from "./ssrf";
import type { SearchResult } from "./types";

const fixture = (name: string) =>
  fs.readFileSync(path.join(import.meta.dirname, "__fixtures__", name), "utf8");

const publicLookup: Lookup = async () => [{ address: "93.184.215.14", family: 4 }];

describe("SSRF guard", () => {
  it.each([
    "http://127.0.0.1/",
    "http://10.0.0.5/",
    "http://192.168.1.1/router",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]/",
    "http://[fd00::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://100.101.102.103/",
    "http://localhost:8123/",
    "http://homeassistant.local/",
    "http://nas/",
  ])("refuses %s", async (url) => {
    await expect(assertPublicUrl(url, publicLookup)).rejects.toBeInstanceOf(SsrfError);
  });

  it("refuses a public name that resolves to a private address", async () => {
    const sneaky: Lookup = async () => [{ address: "192.168.1.20", family: 4 }];
    await expect(assertPublicUrl("https://evil.example.com/", sneaky)).rejects.toThrow(
      "Private and local addresses can't be read.",
    );
  });

  it("refuses other schemes and embedded passwords", async () => {
    await expect(assertPublicUrl("file:///etc/passwd", publicLookup)).rejects.toThrow(
      "Only http and https pages can be read.",
    );
    await expect(assertPublicUrl("https://a:b@example.com/", publicLookup)).rejects.toThrow(
      "Addresses with passwords can't be read.",
    );
  });

  it("lets public addresses through", async () => {
    await expect(
      assertPublicUrl("https://example.com/a?b=1", publicLookup),
    ).resolves.toBeInstanceOf(URL);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
    expect(isPrivateAddress("2606:4700:4700::1111")).toBe(false);
  });
});

describe("redirects", () => {
  afterEach(() => {
    vi.doUnmock("undici");
    vi.resetModules();
  });

  it("checks every hop, so a redirect to localhost is refused", async () => {
    vi.resetModules();
    vi.doMock("undici", async (importOriginal) => {
      const real = await importOriginal<typeof import("undici")>();
      return {
        ...real,
        fetch: vi.fn(
          async () =>
            new Response(null, {
              status: 302,
              headers: { location: "http://localhost:8123/api/states" },
            }),
        ),
      };
    });
    const { safeFetch } = await import("./http");
    const { SsrfError: FreshSsrfError } = await import("./ssrf");
    await expect(
      safeFetch("https://example.com/r", { lookup: publicLookup }),
    ).rejects.toBeInstanceOf(FreshSsrfError);
  });
});

describe("search providers", () => {
  it("maps a SearXNG response", () => {
    const results = mapSearxng(
      {
        results: [
          {
            title: "Proxmox <b>LXC</b>",
            url: "https://pve.proxmox.com/wiki/Linux_Container",
            content: "Containers &amp; more",
            engine: "duckduckgo",
            publishedDate: "2024-03-01T00:00:00",
          },
          { title: "", url: "https://skip.me" },
        ],
      },
      5,
    );
    expect(results).toEqual([
      {
        title: "Proxmox LXC",
        url: "https://pve.proxmox.com/wiki/Linux_Container",
        snippet: "Containers & more",
        engine: "duckduckgo",
        publishedAt: "2024-03-01T00:00:00",
      },
    ]);
  });

  it("maps a Wikipedia search, linking each article", () => {
    expect(
      mapWikipedia({
        query: {
          search: [
            {
              title: "Proxmox Virtual Environment",
              snippet: 'An open-source <span class="searchmatch">server</span> platform',
              timestamp: "2026-11-02T10:00:00Z",
            },
          ],
        },
      }),
    ).toEqual([
      {
        title: "Proxmox Virtual Environment",
        url: "https://en.wikipedia.org/wiki/Proxmox_Virtual_Environment",
        snippet: "An open-source server platform",
        engine: "wikipedia",
        publishedAt: "2026-11-02T10:00:00Z",
      },
    ]);
  });

  it("treats tracking parameters as the same page", () => {
    expect(canonicalUrl("https://a.com/x/?utm_source=x&id=2#top")).toBe("https://a.com/x/?id=2");
  });
});

describe("readPage", () => {
  it("extracts the article as Markdown with absolute links and no images or chrome", () => {
    const page = articleFromHtml(fixture("article.html"), "https://bread.example/starter");
    expect(page.title).toBe("Keeping a sourdough starter alive");
    expect(page.content).toContain("Feed it equal weights of flour and water");
    expect(page.content).toContain("## When things go wrong");
    expect(page.content).toContain("[guide to flour](https://bread.example/guides/flour)");
    expect(page.content).not.toContain("trackEverything");
    expect(page.content).not.toContain("jar.jpg");
    expect(page.content).not.toContain("Privacy");
  });

  it("drops empty links and footnote markers", () => {
    expect(
      cleanMarkdown(
        "Rust,[\\[1\\]](https://w.org/x#cite_note-1) [](https://w.org/logo.svg)fast[\\[citation needed\\]](https://w.org/y)",
      ),
    ).toBe("Rust, fast");
    expect(cleanMarkdown('[Debian](https://w.org/Debian "Debian")')).toBe(
      "[Debian](https://w.org/Debian)",
    );
  });

  it("truncates at a paragraph break", () => {
    const text = `${"a".repeat(70)}\n\n${"b".repeat(70)}`;
    expect(truncateText(text, 100)).toEqual({ text: "a".repeat(70), truncated: true });
  });
});

describe("deep research", () => {
  it("reads queries out of whatever the model wrote", () => {
    expect(parseQueries('<think>hmm</think>["a b c", "d e f"]', "Q?", 5)).toEqual([
      "Q?",
      "a b c",
      "d e f",
    ]);
    expect(parseQueries("Here are queries:\n1. first one\n- second one", "Q?", 5)).toEqual([
      "Q?",
      "first one",
      "second one",
    ]);
  });

  it("picks the paragraphs that match the question", () => {
    const content = [
      "Intro paragraph about nothing much at all, just setting the scene.",
      "Bananas are yellow and grow in bunches in warm places around the world.",
      "Oat milk is made by soaking oats in water and straining the mixture well.",
    ].join("\n\n");
    expect(selectExcerpt(content, "How is oat milk made?", 90)).toBe(
      "Oat milk is made by soaking oats in water and straining the mixture well.",
    );
  });

  it("searches, reads the most-cited pages first and numbers the sources", async () => {
    const config = loadConfig({ NODE_ENV: "test", DATA_DIR: "/tmp/alfred-x" });
    const pages: Record<string, SearchResult> = {
      a: { title: "A", url: "https://a.example/", snippet: "a" },
      b: { title: "B", url: "https://b.example/", snippet: "b" },
      c: { title: "C", url: "https://c.example/", snippet: "c" },
    };
    const search = vi.fn(async (_c: unknown, query: string) =>
      query === "q2" ? [pages.c!, pages.b!] : [pages.a!, pages.b!],
    );
    const read = vi.fn(async (url: string) => {
      if (url.startsWith("https://c."))
        throw new Error("That site refused to let Alfred read the page.");
      return {
        url,
        title: url.includes("a.") ? "Page A" : "Page B",
        content: `Long text about the question topic ${"word ".repeat(60)}`,
        truncated: false,
        totalChars: 400,
      };
    });
    setModelOverride(scriptedModel(() => ({ text: '["q2"]' })));
    const updates: string[] = [];
    const notes = await deepResearch(
      { question: "What about the question topic?", depth: 1 },
      {
        config,
        modelId: "fake-model:latest",
        search: search as never,
        read: read as never,
        progress: (u) => {
          updates.push(u.stage);
        },
      },
    );
    setModelOverride(null);
    expect(notes.queries).toEqual(["What about the question topic?", "q2"]);
    // b appears in both searches, so it is read first.
    expect(read.mock.calls[0]![0]).toBe("https://b.example/");
    expect(notes.sources.map((s) => [s.n, s.title])).toEqual([
      [1, "Page B"],
      [2, "Page A"],
    ]);
    expect(notes.failed).toEqual([
      { url: "https://c.example/", reason: "That site refused to let Alfred read the page." },
    ]);
    expect(updates[0]).toBe("planning");
    expect(updates).toContain("reading");
    expect(updates.at(-1)).toBe("writing");
  });
});
