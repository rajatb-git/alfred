import type { BillsListResult, BillsState, BillUpdateResult } from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeRequestContext } from "../agent/context";
import { saveAccount } from "../google/accounts";
import { clearAccessTokens } from "../google/client";
import type { NewMail } from "../google/gmail/new-mail";
import { setGoogleFetch } from "../google/http";
import { setModelOverride } from "../models/registry";
import { setPushSend } from "../push/push";
import { pushRoutes } from "../push/routes";
import { createFakeGoogleWorld } from "../testing/fake-google-world";
import { defaultFakeScript } from "../testing/fake-script";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import "../tools";
import { checkBills, readEmail, tellOfDue } from "./check";
import { billRoutes } from "./routes";
import { type BillNews, listBills, saveNews, totalOf } from "./store";
import { billsListTool, billsUpdateTool } from "./tools";

const HOME = "alex@fernhill.example";
let pushed: { title: string; body: string }[] = [];

beforeEach(() => {
  pushed = [];
  clearAccessTokens();
  setPushSend((async (_sub: unknown, payload: string) => {
    pushed.push(JSON.parse(payload));
    return { statusCode: 201, body: "", headers: {} };
  }) as never);
});
afterEach(() => {
  vi.useRealTimers();
  setGoogleFetch(null);
  setPushSend(null);
  setModelOverride(null);
});

async function setup() {
  const h = await createHarness({
    env: { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" },
    routes: [billRoutes, pushRoutes],
  });
  await h.request(
    "/api/push/subscriptions",
    json({ endpoint: "https://push.example.com/1", keys: { p256dh: "k", auth: "a" } }),
  );
  return { h, db: h.services.db };
}

/** What's read from an email when the model answers this about it. */
async function read(from: string, subject: string, text: string, answer: object | object[]) {
  setModelOverride(
    scriptedModel(() => ({ text: JSON.stringify({ bills: [answer].flat() }) })),
    [FAKE_MODEL_INFO],
  );
  const message = {
    id: "m",
    threadId: "t",
    internalDate: String(Date.parse("2026-12-01T15:00:00Z")),
    payload: {
      headers: [
        { name: "From", value: from },
        { name: "Subject", value: subject },
      ],
      mimeType: "text/plain",
      body: { data: Buffer.from(text).toString("base64url") },
    },
  };
  const item = { client: { account: { email: HOME } }, message, key: "k" };
  return readEmail(item as unknown as NewMail, "America/Chicago");
}

// The answers are what a small model really gave.
describe("reading a billing email", () => {
  it("takes a card's full balance over its minimum, and doesn't believe a made-up autopay", async () => {
    await setup();
    const statement =
      "Your statement for the card ending in 4421 is ready.\nStatement balance: $1,284.55\nMinimum payment due: $40.00\nPayment due date: 12/26/2026";
    const said = { kind: "bill", event: "due", payee: "Chase", currency: "USD" };
    const [card] = await read("Chase <no.reply@alerts.chase.com>", "Your statement", statement, {
      ...said,
      amount: 40,
      date: "2026-12-26",
      autopay: true,
      account: "4421",
    });
    expect(card).toMatchObject({ amount: 1284.55, date: "2026-12-26", ref: "4421" });
    expect(card?.autopay).toBeUndefined();
    expect(card?.sender).toBe("chase.com");
  });

  it("leaves out amounts and days the email doesn't have, and what isn't a bill", async () => {
    await setup();
    const from = "Lakeshore Power <no-reply@lakeshorepower.co.uk>";
    const said = { kind: "bill", event: "due", payee: "Lakeshore Power", currency: "£" };
    const [bill] = await read(from, "Your bill", "Your bill is ready. Pay by January 9.", [
      { ...said, amount: 98.1, date: "2026-01-09", every: "month" },
      { ...said, kind: "other", amount: 9 },
    ]);
    // January comes after December, whatever year the model says.
    expect(bill).toMatchObject({
      date: "2027-01-09",
      currency: "GBP",
      sender: "lakeshorepower.co.uk",
    });
    expect(bill?.amount).toBeUndefined();
    expect(bill?.every).toBeUndefined();
    const receipt = { ...said, event: "paid", amount: 15 };
    expect(await read(from, "Receipt", "Thanks for paying.", receipt)).toEqual([]);
    const trial = { ...said, event: "trial", date: "2026-12-24" };
    expect(await read(from, "Trial", "Your trial ends soon.", trial)).toEqual([]);
  });
});

describe("keeping bills", () => {
  const news = (more: Partial<BillNews> & Pick<BillNews, "event" | "sentOn">): BillNews => ({
    payee: "Netflix",
    kind: "subscription",
    currency: "USD",
    sender: "netflix.com",
    updatedAt: `${more.sentOn}T15:00:00Z`,
    account: HOME,
    threadId: "t",
    ...more,
  });

  it("tells of a price rise once: when it's announced, or else when it's charged", async () => {
    const { db } = await setup();
    const paid = (sentOn: string, amount: number, payee = "Netflix") =>
      saveNews(db, news({ event: "paid", sentOn, amount, payee }));
    expect(await paid("2026-10-14", 15.49)).toBeUndefined();
    expect(await paid("2026-11-14", 15.49, "Netflix, Inc.")).toBeUndefined();
    const rise = news({ event: "price", sentOn: "2026-12-03", amount: 17.99, date: "2027-01-14" });
    expect(await saveNews(db, rise)).toEqual({
      payee: "Netflix",
      tell: "It goes up to $17.99, from $15.49 on Thu, Jan 14.",
    });
    const [now] = await listBills(db, "2026-12-23");
    // Two payments a month apart show how often it comes round.
    expect(now?.says).toBe(
      "$15.49 every month, renews Thu, Jan 14 (in 22 days), goes up to $17.99 on Thu, Jan 14.",
    );
    expect(await paid("2027-01-14", 17.99)).toBeUndefined();
    const [after] = await listBills(db, "2027-01-20");
    expect(after?.says).toMatch(
      /^\$17\.99 every month, renews .*, up from \$15\.49 since Thu, Jan 14/,
    );
    // One that wasn't announced is told of when it's charged; another plan isn't a rise.
    expect((await paid("2027-02-14", 19.99))?.tell).toBe("It went up from $17.99 to $19.99.");
    expect(await paid("2027-03-14", 49.99)).toBeUndefined();
  });

  it("doesn't let a scam touch a bill it knows", async () => {
    const { db } = await setup();
    await saveNews(
      db,
      news({ event: "paid", sentOn: "2026-12-14", amount: 15.49, every: "month" }),
    );
    const failed = news({ event: "failed", sentOn: "2026-12-18" });
    expect(await saveNews(db, { ...failed, sender: "netfl1x-billing.top" })).toBeUndefined();
    expect((await listBills(db, "2026-12-23"))[0]).toMatchObject({
      status: "paid",
      sender: "netflix.com",
    });
    // Nor start one of its own.
    await saveNews(db, { ...failed, payee: "Hulu", sender: "hu1u.top" });
    expect(await listBills(db, "2026-12-23")).toHaveLength(1);
    expect((await saveNews(db, failed))?.tell).toMatch(/didn't go through.*their own site/);
  });

  it("leaves out single purchases, keeps accounts apart, and adds up what's paid in a month", async () => {
    const { db } = await setup();
    const sentOn = "2026-12-10";
    await saveNews(db, news({ event: "paid", sentOn, payee: "Lamp Shop", amount: 64 }));
    await saveNews(db, news({ event: "paid", sentOn, amount: 15, every: "month" }));
    await saveNews(
      db,
      news({ event: "paid", sentOn, payee: "Domains", amount: 24, every: "year" }),
    );
    const trial = { event: "trial", sentOn, payee: "Paperly", every: "year" } as const;
    await saveNews(db, news({ ...trial, amount: 60, date: "2026-12-25" }));
    const card = {
      event: "due",
      sentOn,
      kind: "bill",
      payee: "Chase",
      date: "2026-12-26",
    } as const;
    await saveNews(db, news({ ...card, amount: 100, ref: "4421" }));
    await saveNews(db, news({ ...card, amount: 200, ref: "7788" }));
    const bills = await listBills(db, "2026-12-23");
    expect(bills.map((b) => [b.payee, b.amount])).toEqual([
      ["Paperly", 60],
      ["Chase", 100],
      ["Chase", 200],
      ["Netflix", 15],
      ["Domains", 24],
    ]);
    expect(totalOf(bills)).toBe("$17.00 a month for 2 subscriptions");
    // A bill that's paid isn't owed, and a renewal with no email still comes round.
    await saveNews(db, news({ ...card, event: "paid", amount: 100, ref: "4421", date: undefined }));
    const later = await listBills(db, "2027-02-01");
    expect(later.find((b) => b.payee === "Netflix")?.due).toBe("2027-02-10");
    expect(later.some((b) => b.ref === "7788")).toBe(false);
  });

  it("doesn't call a bill due that has paid itself", async () => {
    const { db } = await setup();
    const bill = { event: "due", kind: "bill", sentOn: "2026-12-10", date: "2026-12-14" } as const;
    await saveNews(db, news({ ...bill, payee: "Google Fi", amount: 46.06, autopay: true }));
    await saveNews(db, news({ ...bill, payee: "Water", amount: 50 }));
    const on = async (day: string) =>
      Object.fromEntries((await listBills(db, day)).map((b) => [b.payee, b]));
    expect((await on("2026-12-14"))["Google Fi"]).toMatchObject({ status: "due" });
    const later = await on("2026-12-28");
    expect(later["Google Fi"]).toMatchObject({
      status: "paid",
      says: "$46.06, which was to be paid by itself on Mon, Dec 14.",
    });
    expect(later["Google Fi"]?.due).toBeUndefined();
    // One the owner has to pay still waits, and one that failed is told.
    expect(later.Water).toMatchObject({ status: "due" });
    await saveNews(db, news({ ...bill, event: "failed", payee: "Google Fi", amount: 46.06 }));
    expect((await on("2026-12-28"))["Google Fi"]).toMatchObject({ status: "failed" });
  });

  it("notifies once, in the morning, of what needs doing and nothing else", async () => {
    const { db } = await setup();
    const sentOn = "2026-12-20";
    const bill = { event: "due", kind: "bill", sentOn, amount: 50 } as const;
    await saveNews(db, news({ ...bill, payee: "Water", date: "2026-12-26" }));
    await saveNews(db, news({ ...bill, payee: "Insurance", date: "2026-12-26", autopay: true }));
    await saveNews(db, news({ ...bill, payee: "Rent", date: "2027-01-01" }));
    const renews = { event: "renews", sentOn, amount: 18 } as const;
    await saveNews(db, news({ ...renews, payee: "Domains", every: "year", date: "2026-12-29" }));
    await saveNews(db, news({ ...renews, payee: "Gym", every: "month", date: "2026-12-24" }));
    await saveNews(db, news({ ...renews, event: "trial", payee: "Paperly", date: "2026-12-25" }));
    vi.useFakeTimers({ now: new Date("2026-12-23T13:00:00Z"), toFake: ["Date"] });
    await tellOfDue(db, "America/Chicago");
    expect(pushed).toEqual([]);
    vi.setSystemTime(new Date("2026-12-23T15:30:00Z"));
    await tellOfDue(db, "America/Chicago");
    await tellOfDue(db, "America/Chicago");
    expect(pushed.map(({ title }) => title)).toEqual([
      "Paperly trial ends soon",
      "Water is due soon",
      "Domains renews soon",
    ]);
    // Made-up invoices are common, so a new one says where it came from.
    expect(pushed[1]?.body).toBe(
      "$50.00 due Sat, Dec 26 (in 3 days), the first from them, sent from netflix.com.",
    );
  });
});

describe("from the mail to the list", () => {
  it("reads each email once, and changes what the owner says", async () => {
    const { h, db } = await setup();
    setGoogleFetch(createFakeGoogleWorld().google.fetcher);
    let calls = 0;
    setModelOverride(
      scriptedModel((prompt, options) => {
        calls++;
        return defaultFakeScript(prompt, options);
      }),
      [FAKE_MODEL_INFO],
    );
    const turnOn = () =>
      h.request("/api/bills", {
        ...json({ enabled: true, timezone: "Europe/London" }),
        method: "PUT",
      });
    const refused = await turnOn();
    expect((await refused.json()).error).toMatch(/Connect a Google account or iCloud Mail first/);
    await saveAccount(db, {
      email: HOME,
      name: "Alex",
      scopes: [],
      refreshToken: `refresh-${HOME}`,
    });
    await turnOn();
    await checkBills(db);
    const state = async () => (await (await h.request("/api/bills")).json()) as BillsState;
    const first = await state();
    expect(first.error).toBeNull();
    expect(first.bills.map((b) => [b.payee, b.status])).toEqual([
      ["Lakeshore Power", "due"],
      ["Fernhill Radio", "paid"],
    ]);
    // "Every year" and the next day were made up; the payments are a month apart.
    expect(first.bills[1]?.says).toMatch(/^£11\.99 every month, renews .*, up from £9\.99 since/);
    expect(first.total).toBe("£11.99 a month for 1 subscription");
    // Older emails are no news; the bill that's nearly due is, once it's morning.
    expect(pushed.filter(({ title }) => title === "Fernhill Radio")).toEqual([]);
    const before = calls;
    await checkBills(db);
    expect(calls).toBe(before);

    const requestContext = makeRequestContext({
      threadId: "t1",
      modelId: "m",
      think: false,
      toolsets: ["bills"],
      timezone: "Europe/London",
      now: new Date(),
    });
    const list = (await billsListTool.execute!({}, { requestContext } as never)) as BillsListResult;
    const [power, radio] = list.bills;
    const update = (id: string, change: "paid" | "remove") =>
      billsUpdateTool.execute!({ id, change }, {
        requestContext,
      } as never) as Promise<BillUpdateResult>;
    expect((await update(power!.id, "paid")).bill?.says).toMatch(/^£142\.36 paid/);
    expect((await update(radio!.id, "remove")).note).toBe("Fernhill Radio is off the list.");
    expect((await update("bill_nope", "paid")).error).toMatch(/no such bill/);
    expect((await state()).bills.map((b) => b.payee)).toEqual(["Lakeshore Power"]);
    // Its next email doesn't bring it back, and Undo in Settings does.
    await db.execute("DELETE FROM bill_emails WHERE id LIKE '%m-radio-2'");
    await checkBills(db);
    expect((await state()).bills).toHaveLength(1);
    const undo = { ...json({ hidden: false }), method: "PATCH" };
    const back = await (await h.request(`/api/bills/${radio!.id}`, undo)).json();
    expect(back.bills).toHaveLength(2);

    // Marking it as paid can be undone too, until its next email says how it stands.
    const setPaid = async (paid: boolean) => {
      const patch = { ...json({ paid }), method: "PATCH" };
      const { bills } = await (await h.request(`/api/bills/${power!.id}`, patch)).json();
      return bills.find((bill: { id: string }) => bill.id === power!.id);
    };
    await setPaid(true);
    const undone = await setPaid(false);
    expect(undone).toMatchObject({ status: "due", due: power!.due });
    expect(undone.paidOn).toBeUndefined();
    await setPaid(true);
    const { payee, kind, ref, currency, sender } = power!;
    const said = { payee, kind, ref, currency, sender, account: HOME, threadId: "t" };
    const updatedAt = new Date().toISOString();
    const sentOn = updatedAt.slice(0, 10);
    await saveNews(db, { ...said, event: "paid", amount: 142.36, sentOn, updatedAt });
    expect((await setPaid(false)).status).toBe("paid");
  });
});
