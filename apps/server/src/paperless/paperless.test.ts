import type { PaperlessReadResult, PaperlessSearchResult } from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakePaperless } from "../testing/fake-paperless";
import { createHarness, json } from "../testing/harness";
import { getPaperless, setPaperlessFetch } from "./connection";
import { paperlessRoutes } from "./routes";
import { paperlessReadTool, paperlessSearchTool } from "./tools";

// biome-ignore lint/suspicious/noExplicitAny: tools are called directly, as Mastra would
const run = <T>(tool: { execute?: any }, input: unknown) => tool.execute(input, {}) as Promise<T>;

beforeEach(() => setPaperlessFetch(fakePaperless));
afterEach(() => setPaperlessFetch(null));

async function setup() {
  const h = await createHarness({ routes: [paperlessRoutes] });
  const put = (body: unknown) => h.request("/api/paperless", { ...json(body), method: "PUT" });
  return { h, put };
}
const LOGIN = { url: "http://paperless.local:8000/dashboard", token: "good-token" };

describe("connecting Paperless", () => {
  it("seals the token, keeps it from the browser, and says what it found", async () => {
    const { h, put } = await setup();
    const saved = await (await put(LOGIN)).json();
    expect(saved.paperless.url).toBe("http://paperless.local:8000");
    expect(saved.status).toMatchObject({ ok: true, documents: 2 });
    expect((await getPaperless(h.services.db))?.token).toMatch(/^v1\./);
    const shown = await (await h.request("/api/paperless")).json();
    expect(Object.keys(shown.paperless).sort()).toEqual(["connectedAt", "url"]);
  });

  it("saves nothing until it works, and says what to put right", async () => {
    const { h, put } = await setup();
    const error = async (body: unknown) => {
      const res = await put(body);
      expect(res.status).toBe(400);
      return (await res.json()).error as string;
    };
    expect(await error({ url: LOGIN.url })).toMatch(/Paste the API token/);
    expect(await error({ ...LOGIN, url: "paperless" })).toMatch(/isn't a web address/);
    expect(await error({ ...LOGIN, token: "typo" })).toMatch(/turned the token down/);
    setPaperlessFetch(async () =>
      Response.json(null, {
        status: 301,
        headers: { location: "https://papers.example.com/api/" },
      }),
    );
    expect(await error(LOGIN)).toMatch(/Use that address instead|https:\/\/papers\.example\.com/);
    setPaperlessFetch(async () => new Response("<html>"));
    expect(await error(LOGIN)).toMatch(/isn't Paperless/);
    expect(await getPaperless(h.services.db)).toBeUndefined();
  });
});

describe("the Paperless tools", () => {
  it("finds a document with its names, date and a link", async () => {
    const { put } = await setup();
    await put(LOGIN);
    const found = await run<PaperlessSearchResult>(paperlessSearchTool, { query: "car insurance" });
    expect(found.total).toBe(1);
    expect(found.documents[0]).toMatchObject({
      id: 41,
      title: "Car insurance renewal 2026",
      date: "2026-03-02",
      correspondent: "Harbour Mutual",
      type: "Insurance",
      tags: ["car"],
      url: "http://paperless.local:8000/documents/41/details",
    });
    expect(found.documents[0]?.excerpt).toMatch(/^Harbour Mutual\. Your car insurance renews/);
  });

  it("reads a long document in parts, and says when there's none", async () => {
    const { put } = await setup();
    await put(LOGIN);
    const first = await run<PaperlessReadResult>(paperlessReadTool, { id: 41 });
    expect(first.text).toContain("renews on 14 March 2027");
    const rest = await run<PaperlessReadResult>(paperlessReadTool, { id: 41, start: first.next });
    expect(rest.text).toMatch(/The end\.$/);
    expect(rest.next).toBeUndefined();
    const none = await run<PaperlessReadResult>(paperlessReadTool, { id: 99 });
    expect(none.error).toBe("Paperless has nothing there.");
  });
});
