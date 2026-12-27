import { describe, expect, it } from "vitest";
import type { NewMail } from "../google/gmail/new-mail";
import { setModelOverride } from "../models/registry";
import { createHarness } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { readTaxEmail } from "./check";
import { allPapers, keepPaper, listPapers, savePaper } from "./store";

const setup = async () => (await createHarness({})).services.db;

function read(sent: string, subject: string, text: string, said: object) {
  setModelOverride(() => scriptedModel(() => ({ text: JSON.stringify(said) })), [FAKE_MODEL_INFO]);
  const message = {
    id: "m",
    threadId: "t",
    internalDate: String(Date.parse(sent)),
    payload: {
      headers: [{ name: "Subject", value: subject }],
      mimeType: "text/plain",
      body: { data: Buffer.from(text).toString("base64url") },
    },
  };
  const mail = { client: { account: { email: "a@example.com" } }, message, key: "k" };
  return readTaxEmail(mail as unknown as NewMail, "America/Chicago");
}

describe("reading an email about a tax form", () => {
  it("finds the forms and the tax year itself", async () => {
    await setup();
    const text = "Your 1099, including 1099-DIV and 1099-B, is ready.";
    const said = { kind: "ready", payer: "Fidelity", year: 2027 };
    expect(await read("2027-02-10T18:00:00Z", "Your tax form", text, said)).toMatchObject({
      year: 2026,
      forms: ["1099-DIV", "1099-B"],
      readyOn: "2027-02-10",
    });
    const early = "Your 2026 tax documents will be ready by February 16.";
    const coming = { kind: "coming", payer: "Robinhood", year: 2027, expected: "2026-02-16" };
    expect(await read("2026-12-20T18:00:00Z", "Tax documents", early, coming)).toMatchObject({
      year: 2026,
      expectedOn: "2027-02-16",
      readyOn: undefined,
    });
  });
});

describe("the list of tax forms", () => {
  it("expects one from whoever sent one last year, and says which are late", async () => {
    const db = await setup();
    const last = { year: 2025, readyOn: "2026-02-01" };
    await savePaper(db, { ...last, payer: "Fidelity", forms: ["1099-B"] });
    await savePaper(db, { ...last, payer: "Acme", forms: ["W-2"] });
    expect((await listPapers(db, "2027-01-20")).summary).toBe(
      "0 of 2 tax forms for 2026 are here. Still to come: Acme, Fidelity.",
    );
    const came = { payer: "Fidelity", year: 2026, forms: ["1099-B"], readyOn: "2027-02-10" };
    expect((await savePaper(db, came))?.payer).toBe("Fidelity");
    const { papers } = await listPapers(db, "2027-02-10");
    expect(papers.map(({ payer, status }) => [payer, status])).toEqual([
      ["Acme", "late"],
      ["Fidelity", "ready"],
    ]);
    // The same email from a second mailbox is no news, and a corrected form is.
    expect(await savePaper(db, came)).toBeUndefined();
    expect(await savePaper(db, { ...came, isCorrected: true })).toBeDefined();
  });

  it("leaves out for good what won't come", async () => {
    const db = await setup();
    await savePaper(db, { payer: "Old Bank", year: 2025, forms: ["1099-INT"] });
    await listPapers(db, "2027-01-20");
    const paper = (await allPapers(db)).find(({ year }) => year === 2026)!;
    await keepPaper(db, { ...paper, isHidden: true });
    expect((await listPapers(db, "2027-01-20")).papers).toEqual([]);
    expect((await listPapers(db, "2028-01-20")).papers).toEqual([]);
  });
});
