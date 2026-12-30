import type { Brief } from "@alfred/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getBill, keepBill } from "../bills/store";
import { run } from "../db/client";
import { clearAccessTokens } from "../google/client";
import { setConsentOverride } from "../google/consent-override";
import { setGoogleFetch } from "../google/http";
import { googleRoutes } from "../google/routes";
import { setMcpFetch } from "../mcp/http";
import { mcpRoutes } from "../mcp/routes";
import { setModelOverride } from "../models/registry";
import { savePackage } from "../packages/store";
import { setPushSend } from "../push/push";
import { pushRoutes } from "../push/routes";
import { addReminder } from "../reminders/store";
import { saveReturn } from "../returns/store";
import { getSetting, SETTING, setSetting } from "../settings/store";
import { installFakeGoogle } from "../testing/fake-google-world";
import { createFakeMcpServer } from "../testing/fake-mcp-server";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { openingFor, sendBrief } from "./brief";
import { briefRoutes } from "./routes";
import "../tools";

const ZONE = "America/Chicago";
const at = (time: string) => vi.setSystemTime(new Date(`2026-12-28T${time}:00-06:00`));

afterEach(() => {
  vi.useRealTimers();
  setPushSend(null);
  setMcpFetch(null);
});

async function setup(said: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  at("06:50");
  setModelOverride(() => scriptedModel(() => ({ text: said })), [FAKE_MODEL_INFO]);
  const pushed: { title: string; body: string; url?: string }[] = [];
  setPushSend((async (_sub: unknown, payload: string) => {
    pushed.push(JSON.parse(payload));
    return { statusCode: 201, body: "", headers: {} };
  }) as never);
  const h = await createHarness({ routes: [briefRoutes, pushRoutes, mcpRoutes] });
  const { db } = h.services;
  const keys = { p256dh: "k", auth: "a" };
  await h.request(
    "/api/push/subscriptions",
    json({ endpoint: "https://push.example.com/1", keys }),
  );
  for (const key of [SETTING.bills, SETTING.returns]) {
    await setSetting(db, key, { enabled: true, timezone: ZONE });
  }
  await keepBill(db, {
    id: "b",
    payee: "Lakeshore Power",
    kind: "bill",
    amount: 98.1,
    currency: "USD",
    due: "2026-12-30",
    status: "due",
    payments: 1,
    sender: "power.example",
    updatedAt: "2026-12-20T15:00:00Z",
    account: "a@example.com",
    threadId: "t",
  });
  await saveReturn(db, { store: "Oak & Ember", item: "Waxed jacket", by: "2027-02-10" });
  const body = { enabled: true, time: "07:00", timezone: ZONE };
  await h.request("/api/brief", { ...json(body), method: "PUT" });
  const read = async () => (await (await h.request(`/api/brief?timezone=${ZONE}`)).json()) as Brief;
  return { h, db, pushed, read };
}

describe("the morning brief", () => {
  it("comes once, at its time, with only what has something to say", async () => {
    const opening = "Lakeshore Power wants $98.10 by Wednesday.";
    // "Wednesday" is written "Wed" in the facts, so the opening is written without the model.
    const { db, pushed, read } = await setup(opening);
    await sendBrief(db);
    expect(pushed).toEqual([]);
    at("07:01");
    await sendBrief(db);
    await sendBrief(db);
    expect(pushed).toEqual([
      expect.objectContaining({
        title: "Your Monday",
        body: "Lakeshore Power: $98.10 due Wed, Dec 30 (in 2 days).",
        url: "/today",
      }),
    ]);
    const brief = await read();
    expect(brief.sections.map(({ title }) => title)).toEqual(["Bills"]);
    expect(brief.problems).toEqual([]);
  });

  it("lets go of what's over, also when no email says so", async () => {
    const { db, read } = await setup("Hello.");
    await setSetting(db, SETTING.packages, { enabled: true, timezone: ZONE });
    const bill = (await getBill(db, "b"))!;
    const add = (payee: string, due: string, more: object = {}) =>
      keepBill(db, { ...bill, id: payee, payee, due, ...more });
    await add("Water", "2026-12-26");
    await add("Rent", "2026-12-14");
    await add("Google Fi", "2026-12-14", { autopay: true });
    await add("Gym", "2026-12-14", { status: "failed" });
    const trial = { kind: "subscription", status: "paid", trial: true };
    await add("Paperly", "2026-12-20", trial);
    await add("Streamly", "2026-12-29", trial);
    const parcel = { status: "out_for_delivery", account: "a@example.com" } as const;
    const went = (sender: string, updatedAt: string) =>
      savePackage(db, { ...parcel, sender, order: sender, updatedAt, threadId: sender });
    await went("Zappos", "2026-12-24T15:00:00Z");
    await went("Etsy", "2026-12-28T11:00:00Z");
    const lines = (await read()).sections.flatMap((section) => section.lines);
    expect(lines.map(({ text }) => text.replace(/:.*(?= from)|: .*/, "")).sort()).toEqual([
      "Arriving today from Etsy",
      "Gym",
      "Lakeshore Power",
      "Streamly",
      "Water",
    ]);
  });

  it("says whose calendar it couldn't look at, also when the other one answers", async () => {
    vi.useRealTimers();
    const h = await createHarness({ routes: [briefRoutes, googleRoutes] });
    const { google } = installFakeGoogle(h.services.config);
    for (let i = 0; i < 2; i++) {
      const { url } = await (await h.request("/api/google/connect")).json();
      await h.request(url);
    }
    const read = async () => (await (await h.request("/api/brief")).json()) as Brief;
    expect((await read()).problems).toEqual([]);
    google.revoke("alex@lumen-studio.example");
    clearAccessTokens();
    const { problems, sections } = await read();
    for (const title of ["Calendar", "To do"]) {
      expect(problems).toContainEqual(
        expect.stringMatching(
          new RegExp(`^${title} couldn't be looked at for alex@lumen-studio.example\\. .*Google`),
        ),
      );
    }
    // What the other account has is still there.
    expect(sections.map(({ title }) => title)).toContain("Calendar");
    setGoogleFetch(null);
    setConsentOverride(null);
  });

  it("opens with what comes first, in the calendar or not", async () => {
    const { db, read } = await setup("Hello.");
    await run(db, "DELETE FROM bills");
    const medicine = { text: "Calpol for Sam", starts: "2026-12-28T06:55", timezone: ZONE };
    await addReminder(db, medicine);
    await addReminder(db, { ...medicine, text: "Ring school", starts: "2026-12-28T08:15" });
    expect((await read()).opening).toBe(
      "You have 2 things ahead of you today. First, 6:55 AM: Calpol for Sam.",
    );
    at("07:00");
    expect((await read()).opening).toMatch(/one thing ahead of you today\. First, 8:15 AM/);
  });

  it("keeps the morning's sentence until something in it has changed", async () => {
    const said = "Lakeshore Power is due Wed, and that's all.";
    const { db, read } = await setup(said);
    at("07:01");
    await sendBrief(db);
    expect((await read()).opening).toBe(said);
    await keepBill(db, { ...(await getBill(db, "b"))!, due: "2026-12-31" });
    expect((await read()).opening).toMatch(/^Lakeshore Power: \$98\.10 due Thu/);
  });

  it("waits for tomorrow when it's switched on after its time, or the morning has gone", async () => {
    const { db, pushed } = await setup("Hello.");
    at("13:00");
    await sendBrief(db);
    expect(pushed).toEqual([]);
    expect((await getSetting<{ sentOn?: string }>(db, SETTING.brief))?.sentOn).toBeUndefined();
  });

  it("says what each account is worth and how it moved, and carries on when it can't be reached", async () => {
    const { h, read } = await setup("Hello.");
    const dashboard = createFakeMcpServer({ dashboard: true });
    setMcpFetch(dashboard.fetch);
    await h.request(
      "/api/mcp/servers",
      json({ name: "Portfolio Dashboard", url: "http://dash.local/mcp" }),
    );
    expect((await read()).sections.at(-1)).toEqual({
      title: "Portfolio",
      lines: [
        { text: "RB Main: $64,010.55, down $578.70 (0.9%) on the day" },
        { text: "Roth IRA: $20,200.00" },
      ],
    });

    await h.request(
      "/api/mcp/servers",
      json({ name: "Portfolio two", url: "http://gone.local/mcp" }),
    );
    setMcpFetch(async () => {
      throw new Error("ECONNREFUSED");
    });
    const { sections, problems } = await read();
    expect(sections.map(({ title }) => title)).toEqual(["Bills"]);
    expect(problems[0]).toMatch(/^Portfolio couldn't be looked at\./);
  });

  it("keeps the model's opening only when all of it is true", async () => {
    const sections = [{ title: "Bills", lines: [{ text: "Lakeshore Power: $98.10 due Wed" }] }];
    await setup("The $98.10 for Lakeshore Power is due Wed.");
    expect(await openingFor(sections)).toBe("The $98.10 for Lakeshore Power is due Wed.");
    await setup("Lakeshore Power wants $89.10, and Sam called.");
    expect(await openingFor(sections)).toBe("Lakeshore Power: $98.10 due Wed");
  });
});
