import type { BillsState, Misread, RepliesState, ReturnsState } from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { billRoutes } from "../../bills/routes";
import { saveICloud, setImap } from "../../icloud/imap";
import { setModelOverride } from "../../models/registry";
import { replyRoutes } from "../../replies/routes";
import { returnRoutes } from "../../returns/routes";
import { createFakeImap, type FakeMail } from "../../testing/fake-imap";
import { createHarness, json } from "../../testing/harness";
import { FAKE_MODEL_INFO, lastUserText, scriptedModel, systemText } from "../../testing/mock-model";
import { misreadRoutes } from "./misread-routes";

afterEach(() => setImap(null));

async function setup(mails: FakeMail[], say: (prompt: string, system: string) => object) {
  const asked: string[] = [];
  setModelOverride(
    () =>
      scriptedModel((prompt) => {
        asked.push(systemText(prompt));
        return { text: JSON.stringify(say(lastUserText(prompt), systemText(prompt))) };
      }),
    [FAKE_MODEL_INFO],
  );
  setImap(createFakeImap(mails).connect);
  const h = await createHarness({ routes: [billRoutes, returnRoutes, replyRoutes, misreadRoutes] });
  await saveICloud(h.services.db, "alex@icloud.com", "good-pass-word");
  const call = async <T>(path: string, body?: object, method = "POST") => {
    const res = await h.request(path, body ? { ...json(body), method } : { method });
    return (await res.json()) as T & { error?: string };
  };
  // The list of emails is kept for a while, and this has it looked up again.
  const arrives = (mail: FakeMail) => {
    mails.push(mail);
    setImap(createFakeImap(mails).connect);
  };
  return { asked, call, arrives };
}
const ON = { enabled: true, timezone: "America/Chicago" };

describe("that's wrong", () => {
  const club = (month: string, daysAgo: number): FakeMail => ({
    from: "Book Club <club@books.example>",
    subject: `Your statement ${month} 2026`,
    text: "Total $20.00. Thanks for reading with us.",
    daysAgo,
  });

  it("takes off what isn't a bill, and doesn't read the next email like it", async () => {
    const said = { kind: "bill", event: "due", payee: "Book Club", amount: 20, currency: "USD" };
    const { asked, call, arrives } = await setup([club("11", 20)], () => ({ bills: [said] }));
    await call("/api/bills", ON, "PUT");
    const [bill] = (await call<BillsState>("/api/bills/check")).bills;
    const report = { kind: "bill", id: bill!.id, got: bill!.says };
    const [misread] = await call<Misread[]>("/api/misreads", report);
    expect((await call<BillsState>("/api/bills", undefined, "GET")).bills).toEqual([]);

    // Another month's, which only differs in its numbers.
    arrives(club("12", 2));
    const before = asked.length;
    await call("/api/bills/check");
    expect(asked).toHaveLength(before);

    await call(`/api/misreads/${misread!.id}`, undefined, "DELETE");
    expect((await call<BillsState>("/api/bills", undefined, "GET")).bills).toHaveLength(1);
    arrives(club("01", 1));
    await call("/api/bills/check");
    expect(asked).toHaveLength(before + 1);
  });

  it("reads the email again when something in it was wrong, knowing what", async () => {
    const mails: FakeMail[] = [
      {
        from: "Harbour Bank <no-reply@harbour.example>",
        subject: "Your statement",
        text: "Pay $40.00 now or $1284.55 in all.",
        daysAgo: 2,
      },
    ];
    const { call } = await setup(mails, (_prompt, system) => ({
      bills: [
        {
          kind: "bill",
          event: "due",
          payee: "Harbour Bank",
          currency: "USD",
          amount: system.includes("the whole balance") ? 1284.55 : 40,
        },
      ],
    }));
    await call("/api/bills", ON, "PUT");
    const [bill] = (await call<BillsState>("/api/bills/check")).bills;
    expect(bill!.amount).toBe(40);
    const report = { kind: "bill", id: bill!.id, got: bill!.says };
    const [misread] = await call<Misread[]>("/api/misreads", report);
    const why = { why: "It should be the whole balance" };
    await call(`/api/misreads/${misread!.id}`, why, "PATCH");
    const { bills } = await call<BillsState>("/api/bills/check");
    expect(bills.map(({ amount }) => amount)).toEqual([1284.55]);
  });

  it("still reads a shop's next order after one was wrong", async () => {
    const order = (number: number, daysAgo: number): FakeMail => ({
      from: "Trail Shop <orders@trail.example>",
      subject: `Your order #${number}`,
      text: "Wool socks. Return them until January 20, 2027.",
      daysAgo,
    });
    const { asked, call, arrives } = await setup([order(1, 9)], () => ({
      kind: "goods",
      store: "Trail Shop",
      item: "Wool socks",
      returnBy: "2027-01-20",
    }));
    await call("/api/returns", ON, "PUT");
    const [item] = (await call<ReturnsState>("/api/returns/check")).returns;
    await call("/api/misreads", { kind: "return", id: item!.id, got: item!.says });
    expect((await call<ReturnsState>("/api/returns", undefined, "GET")).returns).toEqual([]);
    arrives(order(2, 1));
    await call("/api/returns/check");
    expect(asked.at(-1)).toContain("You got these emails wrong before");
  });

  it("does it for a conversation too, and says when the email can't be opened", async () => {
    const mails: FakeMail[] = [
      { from: "Sam <sam@example.com>", subject: "Ha", text: "Who knew?", daysAgo: 2 },
    ];
    const { call } = await setup(mails, () => ({ what: "Who knew?", needsAnswer: true }));
    await call("/api/replies", ON, "PUT");
    const [reply] = (await call<RepliesState>("/api/replies/check")).waiting;
    const report = { kind: "reply", id: reply!.id, got: reply!.says };
    const waiting = async () =>
      (await call<RepliesState>("/api/replies", undefined, "GET")).waiting.length;
    const [misread] = await call<Misread[]>("/api/misreads", report);
    expect(await waiting()).toBe(0);
    await call(`/api/misreads/${misread!.id}`, undefined, "DELETE");
    expect(await waiting()).toBe(1);

    mails.length = 0;
    setImap(createFakeImap(mails).connect);
    expect((await call("/api/misreads", report)).error).toMatch(/nothing changed/);
    expect(await waiting()).toBe(1);
  });
});
