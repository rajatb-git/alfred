import { describe, expect, it } from "vitest";
import { type Db, run } from "../db/client";
import { keepReturn, saveReturn } from "../returns/store";
import { createHarness } from "../testing/harness";
import { dismissAlert, listAlerts } from "./watch";

const TODAY = "2026-12-27";
let made = 0;

const buy = (db: Db, date: string, merchant: string, amount: number, more: object = {}) => {
  const spent = { accountId: "a", amount, merchant, category: "Shopping", pending: false, ...more };
  return run(db, "INSERT INTO spending (id, bank_id, date, spent) VALUES (?, 'b', ?, ?)", [
    `t${++made}`,
    date,
    JSON.stringify(spent),
  ]);
};
const setup = async () => (await createHarness({})).services.db;
const titles = async (db: Db) => (await listAlerts(db, TODAY)).map(({ title }) => title);

describe("double charges", () => {
  it("finds the same charge twice, but not what was given back, is held, small or a habit", async () => {
    const db = await setup();
    await buy(db, "2026-12-20", "Target", 48.2);
    await buy(db, "2026-12-21", "Target", 48.2);
    for (const amount of [30, 30, -30]) await buy(db, "2026-12-20", "Gap", amount);
    await buy(db, "2026-12-22", "Hotel", 90);
    await buy(db, "2026-12-22", "Hotel", 90, { pending: true });
    for (let i = 0; i < 2; i++) await buy(db, "2026-12-22", "Coffee", 5);
    for (const day of ["01", "08", "15"]) {
      for (let i = 0; i < 2; i++) await buy(db, `2026-12-${day}`, "Cinema", 14);
    }
    expect(await titles(db)).toEqual(["Target may have charged you twice"]);
    const [alert] = await listAlerts(db, TODAY);
    expect(alert!.says).toContain("$48.20 on Sun, Dec 20 and Mon, Dec 21");
    await dismissAlert(db, alert!.id);
    expect(await titles(db)).toEqual([]);
  });
});

describe("subscriptions", () => {
  it("finds what comes round at one price, and isn't a bill or a shop", async () => {
    const db = await setup();
    for (const month of ["10", "11", "12"]) {
      await buy(db, `2026-${month}-05`, "Streamly", 12.99);
      await buy(db, `2026-${month}-07`, "City Water", 40, { category: "Bills and utilities" });
    }
    await buy(db, "2025-12-10", "Domains Co", 15);
    await buy(db, "2026-12-10", "Domains Co", 15);
    for (const day of ["2025-12-11", "2026-05-02", "2026-12-11"]) await buy(db, day, "Shop", 25);
    // Ended in the summer.
    for (const month of ["05", "06", "07"]) await buy(db, `2026-${month}-05`, "Old Gym", 30);
    expect((await titles(db)).sort()).toEqual([
      "Domains Co charges you every year",
      "Streamly charges you every month",
    ]);
  });
});

describe("refunds", () => {
  it("says when one hasn't come two weeks after something went back", async () => {
    const db = await setup();
    await buy(db, "2026-11-20", "TARGET.COM", 60);
    const lamp = { store: "Target", item: "Lamp", price: "$60.00", threadId: "t" };
    await saveReturn(db, { ...lamp, by: "2027-01-31" });
    await saveReturn(db, { ...lamp, isReturned: true, sentBackOn: "2026-12-05" });
    // Kept, sent back a week ago, and paid with a card that isn't connected.
    await keepReturn(db, { id: "k", store: "Target", item: "Rug", by: "2027-01-31", isDone: true });
    await saveReturn(db, {
      ...lamp,
      item: "Cup",
      threadId: "u",
      isReturned: true,
      sentBackOn: "2026-12-20",
    });
    await saveReturn(db, { store: "Ikea", isReturned: true, sentBackOn: "2026-12-05" });
    expect(await titles(db)).toEqual(["No refund from Target yet"]);
    // Less the postage.
    await buy(db, "2026-12-15", "TARGET.COM", -52.5);
    expect(await titles(db)).toEqual([]);
  });
});
