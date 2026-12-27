import { describe, expect, it } from "vitest";
import type { NewMail } from "../google/gmail/new-mail";
import { setModelOverride } from "../models/registry";
import { createHarness } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { readReturn } from "./check";
import { allReturns, listReturns, saveReturn } from "./store";

const setup = async () => (await createHarness({})).services.db;

/** An email sent December 1, 2026, and what the model says of it. */
function read(subject: string, text: string, said: object) {
  setModelOverride(() => scriptedModel(() => ({ text: JSON.stringify(said) })), [FAKE_MODEL_INFO]);
  const message = {
    id: "m",
    threadId: "t",
    internalDate: String(Date.parse("2026-12-01T18:00:00Z")),
    payload: {
      headers: [
        { name: "From", value: "Oak & Ember <orders@oak.example>" },
        { name: "Subject", value: subject },
      ],
      mimeType: "text/plain",
      body: { data: Buffer.from(text).toString("base64url") },
    },
  };
  const mail = { client: { account: { email: "a@example.com" } }, message, key: "k" };
  return readReturn(mail as unknown as NewMail, "America/Chicago");
}
const said = { kind: "goods", store: "Oak & Ember", item: "Waxed jacket" };

describe("reading an order email", () => {
  it("takes the day it gives, and counts from the email when it only gives days", async () => {
    await setup();
    const day = "Order OE-7731. Eligible for return through January 31.";
    expect(
      await read("Your order", day, { ...said, order: "OE-7731", returnBy: "2026-01-31" }),
    ).toMatchObject({ by: "2027-01-31", order: "OE-7731" });
    // Members get longer, and nobody says whether the owner is one.
    const days = "Members have 365 days to return items. Others have 30 days.\nArrives in 9 days.";
    expect(await read("Your order", days, { ...said, returnDays: 365 })).toMatchObject({
      by: "2026-12-31",
      isEstimate: true,
    });
  });

  it("doesn't take a delivery day, a made-up day or a shop's usual days for it", async () => {
    await setup();
    const text = "Arriving December 4.\nQuestions?\nSee our site.\nReturns are easy.";
    expect(await read("Your order", text, { ...said, returnBy: "2026-12-04" })).toBeUndefined();
    expect(await read("Your order", text, { ...said, returnBy: "2027-01-31" })).toBeUndefined();
    expect(await read("Your order", text, { ...said, returnDays: 90 })).toBeUndefined();
  });
});

describe("keeping returns", () => {
  it("keeps a written day over a counted one, and drops what went back", async () => {
    const db = await setup();
    const order = { store: "Oak & Ember", order: "OE-7731", item: "Waxed jacket" };
    await saveReturn(db, { ...order, by: "2027-01-31" });
    await saveReturn(db, { ...order, by: "2027-01-10", isEstimate: true });
    const [jacket] = await listReturns(db, "2027-01-29");
    expect(jacket?.says).toBe("Can go back until Sun, Jan 31 (in 2 days).");
    expect(await listReturns(db, "2027-02-01")).toEqual([]);

    await saveReturn(db, { store: "Oak & Ember, Inc.", order: "OE-7731", isReturned: true });
    expect(await listReturns(db, "2027-01-29")).toEqual([]);
    // Its delivery email comes late, and doesn't bring it back.
    await saveReturn(db, { ...order, by: "2027-02-10" });
    expect(await listReturns(db, "2027-01-29")).toEqual([]);
    expect(await allReturns(db)).toHaveLength(1);
  });
});
