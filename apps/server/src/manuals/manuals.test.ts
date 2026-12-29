import type { ManualFindResult, ManualRecord, ManualSaveResult } from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setModelOverride } from "../models/registry";
import { FAKE_MANUAL_URL, fakeWeb } from "../testing/fake-web";
import { makePdf, uploadForm } from "../testing/fixtures";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { createThread, upsertMessage } from "../threads/store";
import { uploadRoutes } from "../uploads/routes";
import { setWebOverride } from "../web/override";
import { bestPages } from "./pages";
import { manualRoutes } from "./routes";
import { mentionsModel } from "./save";
import { manualsFindTool, manualsSaveTool } from "./tools";

// biome-ignore lint/suspicious/noExplicitAny: tools are called directly, as Mastra would
const run = <T>(tool: { execute?: any }, input: unknown) => tool.execute(input, {}) as Promise<T>;
const save = (input: object) => run<ManualSaveResult>(manualsSaveTool, input);
const find = (input: object) => run<ManualFindResult>(manualsFindTool, input);

beforeEach(() => setWebOverride(fakeWeb));
afterEach(() => setWebOverride({}));

const setup = () => createHarness({ routes: [manualRoutes, uploadRoutes] });
const ESPRESSO = { product: "Espresso machine", model: "Lumo EM500", url: FAKE_MANUAL_URL };

/** Answers any address with this page. */
const site = (body: string | Buffer, contentType = "text/html") =>
  setWebOverride({
    fetch: async (url) => ({
      url,
      status: 200,
      contentType,
      body: Buffer.from(body),
      truncated: false,
    }),
  });

describe("saving a manual", () => {
  it("keeps the right one once, and finds the page that answers", async () => {
    const h = await setup();
    const { manual } = await save(ESPRESSO);
    expect(manual).toMatchObject({ product: "Espresso machine", model: "Lumo EM500", pages: 6 });
    expect((await save(ESPRESSO)).manual?.id).toBe(manual?.id);

    const { pages } = await find({
      product: "my espresso machine",
      question: "How do I clean it?",
    });
    expect(pages[0]).toMatchObject({ manual: "Espresso machine, Lumo EM500", page: 3 });
    expect(pages[0]?.text).toContain("cleaning disc");
    const next = await find({ product: "EM500", question: "descale", page: 3 });
    expect(next.pages.map((p) => p.page)).toEqual([3, 4]);

    const file = `/api/uploads/${manual?.uploadId}`;
    expect((await h.request(file)).status).toBe(200);
    expect((await h.request(`/api/manuals/${manual?.id}`, { method: "DELETE" })).status).toBe(204);
    expect(await (await h.request("/api/manuals")).json()).toEqual([]);
    expect((await h.request(file)).status).toBe(404);
  });

  it("leaves the file when a chat has it too", async () => {
    const h = await setup();
    const { manual } = await save(ESPRESSO);
    const file = `/api/uploads/${manual!.uploadId}`;
    await createThread(h.services.db, { id: "thr_1" });
    const content = { role: "user", parts: [{ type: "file", url: `${file}/content` }] };
    const said = { id: "m1", parent_id: null, format: "ai-sdk/v6", content };
    await upsertMessage(h.services.db, "thr_1", said);
    await h.request(`/api/manuals/${manual!.id}`, { method: "DELETE" });
    expect((await h.request(file)).status).toBe(200);
  });

  it("refuses one from the web that's for another model, and keeps nothing of it", async () => {
    const h = await setup();
    const wrong = await save({ ...ESPRESSO, model: "Lumo EM900" });
    expect(wrong.error).toMatch(/never mentions Lumo EM900.*Try another/);
    expect(await (await h.request("/api/manuals")).json()).toEqual([]);
    const left = await h.services.db.execute("SELECT COUNT(*) AS n FROM uploads");
    expect(Number(left.rows[0]?.n)).toBe(0);
  });

  it("finds a manual by model alone, past pages and leaflets that only name it", async () => {
    const h = await setup();
    const leaflet = makePdf(["Lumo EM500. Now in red."]);
    const tried: string[] = [];
    setWebOverride({
      search: async () =>
        ["https://shop.example/em500", "https://shop.example/leaflet.pdf"].map((url) => ({
          url,
          title: "EM500",
          snippet: "",
        })),
      fetch: async (url, options) => {
        tried.push(url);
        if (url === FAKE_MANUAL_URL) return fakeWeb.fetch(url, options);
        const page = `<html><body><a href="${FAKE_MANUAL_URL}">Manual</a></body></html>`;
        const body = url.endsWith(".pdf") ? leaflet : Buffer.from(page);
        return { url, status: 200, contentType: "", body, truncated: false };
      },
    });
    const { product, model } = ESPRESSO;
    const { manual } = await save({ product, model });
    expect(manual?.sourceUrl).toBe(FAKE_MANUAL_URL);
    expect(tried).toEqual([
      "https://shop.example/leaflet.pdf",
      "https://shop.example/em500",
      FAKE_MANUAL_URL,
    ]);
    const none = await h.request("/api/manuals", json({ product: "Kettle", model: "Lumo K20" }));
    expect((await none.json()).error).toMatch(/found no manual that names Lumo K20/);
  });

  it("gives the pages that turned it away, the ones that name the model first", async () => {
    const h = await setup();
    const guide = { url: "https://support.lumo-coffee.example/9379", title: "TH100 owner's guide" };
    const other = { url: "https://shop.example/kettle", title: "Kettles" };
    const refuse = (results: object[]) =>
      setWebOverride({
        search: async () => results.map((result) => ({ snippet: "", ...result })) as never,
        fetch: async (url) => ({
          url,
          // The last one opens, and has nothing.
          status: url.includes("blog") ? 200 : 403,
          contentType: "text/html",
          body: Buffer.from("<p>Hello</p>"),
          truncated: false,
        }),
      });
    const product = { product: "Drink system", model: "Lumo TH100" };
    refuse([other, guide, { url: "https://blog.example/th100", title: "TH100 review" }]);
    const found = await save(product);
    expect(found.error).toMatch(/don't let Alfred in\. Open one in your browser, save the PDF/);
    expect(found.blocked).toEqual([guide]);
    refuse([other]);
    expect((await save(product)).blocked).toEqual([other]);

    // An address the owner gave, and one asked for in Settings.
    const given = await save({ ...product, url: guide.url });
    expect(given.error).toMatch(/doesn't let Alfred download it\. Open it in your browser/);
    const res = await h.request("/api/manuals", json({ ...product, url: guide.url }));
    expect(res.status).toBe(400);
    expect((await res.json()).blocked).toEqual([{ url: guide.url, title: "Lumo TH100 manual" }]);
    expect(await (await h.request("/api/manuals")).json()).toEqual([]);
  });

  it("names the files a download page links to", async () => {
    await setup();
    site('<a href="/files/em500.pdf?v=2">EM500 manual</a><a href="/shop">Shop</a>');
    const page = await save({ ...ESPRESSO, url: "https://lumo-coffee.example/support" });
    expect(page.pdfs).toEqual([
      { url: "https://lumo-coffee.example/files/em500.pdf?v=2", title: "EM500 manual" },
    ]);
    site("<p>EM500, in stock</p>");
    expect((await save({ ...ESPRESSO, url: "https://shop.example/em500" })).error).toMatch(
      /no manual on that page/,
    );
  });

  it("keeps instructions written on a web page, and searches them too", async () => {
    await setup();
    const steps = "<p>Rinse the EM500 tank with warm water and let it dry.</p>".repeat(60);
    site(`<!doctype html><html><head><title>EM500 care</title></head><body><article>
      <h1>EM500 care</h1>${steps}<p>Polish the chrome weekly.</p></article></body></html>`);
    const { manual, error } = await save({
      ...ESPRESSO,
      url: "https://lumo-coffee.example/care",
    });
    expect(error).toBeUndefined();
    expect(manual?.pages).toBeUndefined();
    const { pages } = await find({ product: "espresso", question: "polish chrome" });
    expect(pages[0]?.text).toContain("Polish the chrome");
  });

  it("takes the owner's own file, with a warning when it doesn't name the model", async () => {
    const h = await setup();
    const add = async (text: string) => {
      const form = uploadForm("manual.pdf", "application/pdf", makePdf([text]));
      const upload = await (await h.request("/api/uploads", { method: "POST", body: form })).json();
      return h.request(
        "/api/manuals",
        json({ product: "Kettle", model: "Lumo K20", uploadId: upload.id }),
      );
    };
    const kept = (await (await add("Fill the kettle to the line.")).json()) as ManualSaveResult;
    expect(kept.manual?.product).toBe("Kettle");
    expect(kept.warning).toMatch(/never mentions Lumo K20/);
    const scan = await add("");
    expect(scan.status).toBe(400);
    expect((await scan.json()).error).toMatch(/may be a scan/);
    expect((await (await h.request("/api/manuals")).json()) as ManualRecord[]).toHaveLength(1);
  });

  it("says what is saved when asked about something that isn't", async () => {
    await setup();
    await save(ESPRESSO);
    const { error } = await find({ product: "dishwasher", question: "salt" });
    expect(error).toMatch(/no saved manual for "dishwasher".*Espresso machine, Lumo EM500/);
  });
});

describe("telling models apart", () => {
  it("allows for how labels and manuals write them", () => {
    expect(mentionsModel("The Bambino Plus (BES500) guide", "Breville BES500BSS")).toBe(true);
    expect(mentionsModel("Model BES 870 XL", "Breville BES870XL")).toBe(true);
    expect(mentionsModel("Breville the Bambino™ Plus", "Breville Bambino Plus")).toBe(true);
    expect(mentionsModel("Breville the Bambino™", "Breville Bambino Plus")).toBe(false);
    expect(mentionsModel("Breville BES990 manual", "Breville BES500")).toBe(false);
  });

  it("ranks the page with the rarer word first, past the ones that only say the name", () => {
    const pages = ["machine machine machine", "machine descaling", "nothing"].map((text, i) => ({
      manual: "m",
      uploadId: "u",
      page: i + 1,
      text,
    }));
    expect(bestPages(pages, "descale the machine").map((p) => p.page)).toEqual([1, 2]);
    expect(bestPages(pages, "descale")[0]?.page).toBe(2);
  });
});

describe("what the manual says to do regularly", () => {
  afterEach(() => setModelOverride(null));

  it("suggests what the pages state, and drops an interval that was made up", async () => {
    await setup();
    const upkeep = [
      { task: "Descale", every: 3, unit: "month", page: 4 },
      { task: "Clean the grinder", every: 2, unit: "week", page: 4 },
    ];
    setModelOverride(
      scriptedModel(() => ({ text: JSON.stringify({ upkeep }) })),
      [FAKE_MODEL_INFO],
    );
    const { suggestions, manual } = await save(ESPRESSO);
    expect(suggestions).toEqual([upkeep[0]]);
    // It's known now, so asking again neither searches nor suggests.
    expect(await save({ product: "Espresso machine", model: "Lumo EM500" })).toEqual({ manual });
  });

  it("keeps a product's dates even when there's no manual to find", async () => {
    await setup();
    const { manual, warning, error } = await save({
      product: "Kettle",
      model: "Lumo K20",
      boughtOn: "2026-06-03",
      warrantyUntil: "2028-06-03",
    });
    expect(error).toBeUndefined();
    expect(warning).toMatch(/^Kept without a manual\./);
    expect(manual).toMatchObject({ boughtOn: "2026-06-03", warrantyUntil: "2028-06-03" });
    expect(manual?.uploadId).toBeUndefined();
  });
});
