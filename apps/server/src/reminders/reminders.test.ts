import type { ReminderListResult, ReminderResult, UpkeepResult } from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeRequestContext } from "../agent/context";
import { manualRoutes } from "../manuals/routes";
import { addManual, listManuals } from "../manuals/store";
import { manualsDoneTool, manualsUpkeepTool } from "../manuals/tools";
import { setUpkeep } from "../manuals/upkeep";
import { setPushSend } from "../push/push";
import { pushRoutes } from "../push/routes";
import { createHarness, json } from "../testing/harness";
import { reminderRoutes } from "./routes";
import { sendDue } from "./run";
import { listReminders, nextTime } from "./store";
import { remindersAddTool, remindersListTool, remindersPromptTool } from "./tools";

const ZONE = "America/Chicago";
// Tuesday, 9 AM in Chicago.
const NOW = new Date("2026-12-22T15:00:00Z");
let pushed: { title: string; body: string }[] = [];

const run = <T>(
  // biome-ignore lint/suspicious/noExplicitAny: tools are called directly, as Mastra would
  tool: { execute?: any },
  input: unknown,
) =>
  tool.execute(input, {
    requestContext: makeRequestContext({
      threadId: "t",
      modelId: "fake",
      think: false,
      toolsets: [],
      timezone: ZONE,
      now: new Date(),
    }),
  }) as Promise<T>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  pushed = [];
  setPushSend((async (_sub: unknown, payload: string) => {
    pushed.push(JSON.parse(payload));
    return { statusCode: 201, body: "", headers: {} };
  }) as never);
});
afterEach(() => {
  vi.useRealTimers();
  setPushSend(null);
});

async function setup(device = true) {
  const h = await createHarness({ routes: [reminderRoutes, manualRoutes, pushRoutes] });
  if (device) {
    const subscription = {
      endpoint: "https://push.example.com/1",
      keys: { p256dh: "k", auth: "a" },
    };
    await h.request("/api/push/subscriptions", json(subscription));
  }
  return { h, db: h.services.db };
}

const at = (iso: string) => {
  vi.setSystemTime(new Date(iso));
  return new Date(iso);
};

describe("when a reminder comes round", () => {
  const next = (starts: string, after: string, every?: number, unit?: never) =>
    nextTime({ starts, timezone: ZONE, every, unit }, new Date(after))?.toISOString();

  it("keeps the owner's clock over a change of clocks", () => {
    // 8 AM is 14:00 UTC in winter and 13:00 in summer.
    const daily = (after: string) => next("2026-03-06T08:00", after, 1, "day" as never);
    expect(daily("2026-03-07T00:00:00Z")).toBe("2026-03-07T14:00:00.000Z");
    expect(daily("2026-03-08T00:00:00Z")).toBe("2026-03-08T13:00:00.000Z");
  });

  it("counts months from the first time, and skips weekends", () => {
    const monthly = (after: string) => next("2026-01-31T09:00", after, 1, "month" as never);
    expect(monthly("2026-02-01T00:00:00Z")).toBe("2026-02-28T15:00:00.000Z");
    expect(monthly("2026-03-01T00:00:00Z")).toBe("2026-03-31T14:00:00.000Z");
    // The Friday's 9 AM has passed, so the next is Monday's.
    expect(next("2026-12-25T09:00", "2026-12-25T16:00:00Z", 1, "weekday" as never)).toBe(
      "2026-12-28T15:00:00.000Z",
    );
    expect(next("2026-12-22T08:00", NOW.toISOString())).toBeUndefined();
  });
});

describe("reminders", () => {
  it("sends one at its time, once", async () => {
    const { db } = await setup();
    const { reminder, warning } = await run<ReminderResult>(remindersAddTool, {
      text: "Take the bins out",
      at: "2026-12-22T18:00",
    });
    expect(reminder?.nextAt).toBe("2026-12-23T00:00:00.000Z");
    expect(warning).toBeUndefined();
    await sendDue(db, at("2026-12-22T23:59:00Z"));
    expect(pushed).toEqual([]);
    await sendDue(db, at("2026-12-23T00:00:05Z"));
    await sendDue(db, at("2026-12-23T00:00:20Z"));
    expect(pushed).toEqual([
      expect.objectContaining({ title: "Reminder", body: "Take the bins out" }),
    ]);
    expect(await listReminders(db)).toEqual([]);
  });

  it("sends a repeating one once after a week off, then keeps going", async () => {
    const { db } = await setup();
    await run(remindersAddTool, { text: "Vitamins", at: "2026-12-23T08:00", unit: "day" });
    await sendDue(db, at("2026-12-30T20:00:00Z"));
    expect(pushed).toHaveLength(1);
    const [left] = await listReminders(db);
    expect(left?.nextAt).toBe("2026-12-31T14:00:00.000Z");
  });

  it("says what's wrong with a time, and when nobody would get it", async () => {
    await setup(false);
    const add = (when: string) =>
      run<ReminderResult>(remindersAddTool, { text: "Call Sam", at: when });
    expect((await add("2026-12-22T08:00")).error).toBe(
      "That time has passed. It's 2026-12-22T09:00 now.",
    );
    expect((await add("2026-12-23")).error).toMatch(/what time of day/);
    expect((await add("teatime")).error).toMatch(/isn't a date or time/);
    expect((await add("2026-12-22T10:00")).warning).toMatch(/Settings, Notifications/);
  });

  it("makes a scheduled prompt for something Alfred has to do, and lists and removes both", async () => {
    const { h } = await setup();
    await run(remindersAddTool, { text: "Bins", at: "2026-12-24T07:00", every: 2, unit: "week" });
    await run(remindersPromptTool, {
      name: "Week ahead",
      prompt: "What's on my calendar next week?",
      repeat: "week",
      weekday: 0,
      time: "18:00",
    });
    const list = await run<ReminderListResult>(remindersListTool, {});
    expect(list.reminders[0]?.when).toBe("Thu 24 Dec 2026, 07:00, then every 2 weeks");
    expect(list.prompts).toEqual([
      expect.objectContaining({ name: "Week ahead", when: "Sun 27 Dec 2026, 18:00" }),
    ]);
    const gone = await h.request(`/api/reminders/${list.reminders[0]?.id}`, { method: "DELETE" });
    expect(gone.status).toBe(204);
  });
});

describe("upkeep", () => {
  it("notifies in the morning it's due, again each week, and counts on from when it's done", async () => {
    const { db } = await setup();
    const { upkeep } = await run<UpkeepResult>(manualsUpkeepTool, {
      product: "Furnace",
      task: "Change the filter",
      every: 3,
      unit: "month",
      lastDone: "2026-10-01",
    });
    expect(upkeep).toMatchObject({ due: "2027-01-01", lastDone: "2026-10-01" });
    await sendDue(db, at("2027-01-01T14:59:00Z"));
    expect(pushed).toEqual([]);
    await sendDue(db, at("2027-01-01T15:00:00Z"));
    await sendDue(db, at("2027-01-07T15:00:00Z"));
    await sendDue(db, at("2027-01-08T15:00:00Z"));
    expect(pushed.map((p) => p.title)).toEqual(Array(2).fill("Furnace: Change the filter"));

    const done = await run<UpkeepResult>(manualsDoneTool, {
      product: "the furnace",
      task: "changed the filter",
    });
    expect(done.upkeep).toMatchObject({ due: "2027-04-08", lastDone: "2027-01-08" });
    await sendDue(db, at("2027-01-20T15:00:00Z"));
    expect(pushed).toHaveLength(2);
  });

  it("starts from today, changes a task instead of doubling it, and goes with its product", async () => {
    const { h, db } = await setup();
    const kettle = await addManual(db, { product: "Kettle", model: "K20" });
    const timezone = ZONE;
    await setUpkeep(db, kettle, { task: "Descale", every: 1, unit: "month", timezone });
    const [saved] = await listManuals(db);
    expect(saved?.upkeep[0]?.due).toBe("2027-01-22");
    await setUpkeep(db, saved!, { task: "descale", every: 2, unit: "week", timezone });
    expect((await listManuals(db))[0]?.upkeep).toEqual([
      expect.objectContaining({ task: "Descale", every: 2, unit: "week", due: "2027-01-05" }),
    ]);
    // Overdue already: it comes up tomorrow morning, not this second.
    await setUpkeep(db, saved!, {
      task: "Rinse",
      every: 1,
      unit: "day",
      lastDone: "2026-12-01",
      timezone,
    });
    await sendDue(db, NOW);
    expect(pushed).toEqual([]);
    await sendDue(db, at("2026-12-23T15:00:00Z"));
    expect(pushed).toHaveLength(1);

    expect((await h.request(`/api/manuals/${kettle.id}`, { method: "DELETE" })).status).toBe(204);
    const left = await db.execute("SELECT COUNT(*) AS n FROM upkeep");
    expect(Number(left.rows[0]?.n)).toBe(0);
  });
});
