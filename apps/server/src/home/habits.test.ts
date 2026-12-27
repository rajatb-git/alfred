import type { HabitsState } from "@alfred/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type FakeHomeAssistant, installFakeHomeAssistant } from "../testing/fake-home-assistant";
import { createHarness, json } from "../testing/harness";
import { setHomeFetch } from "./connection";
import { habitsIn } from "./habits";
import { homeRoutes } from "./routes";

const ZONE = "America/Chicago";
// A Monday.
const NOW = Date.parse("2026-12-28T18:00:00Z");
const NAMES = new Map([
  ["light.porch", "Porch Light"],
  ["light.hall", "Hall Light"],
  ["switch.coffee", "Coffee Machine"],
  ["fan.office", "Office Fan"],
]);

/** Something done at a time on some days of December. */
const did = (days: number[], time: string, id: string, state: string, more: object = {}) =>
  days.map((day) => ({
    when: `2026-12-${String(day).padStart(2, "0")}T${time}:00-06:00`,
    entity_id: id,
    state,
    ...more,
  }));
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const says = (log: Parameters<typeof habitsIn>[0]) =>
  habitsIn(log, NAMES, ZONE, NOW).map((habit) => habit.says);

describe("finding habits", () => {
  it("puts what's done together in one, also around midnight, and leaves automations out", () => {
    const log = [
      ...did([15, 17, 19, 21, 23, 25, 27], "23:50", "light.porch", "off"),
      ...did([15, 17, 19, 21, 23, 25, 27], "23:52", "light.hall", "off"),
      // The same evenings, a little after midnight.
      ...did([17, 19, 21, 23, 25], "00:05", "light.porch", "off"),
      ...did([17, 19, 21, 23, 25], "00:05", "light.hall", "off"),
      ...did(range(15, 28), "07:00", "fan.office", "on", { context_domain: "automation" }),
    ];
    expect(says(log)).toEqual([
      "You turn off the Hall Light and Porch Light around 11:50 PM most days: 12 times in the last 13 days.",
    ]);
  });

  it("knows weekdays from every day, and doesn't take a few times for a habit", () => {
    const weekdays = [15, 16, 17, 18, 21, 22, 23, 24, 25, 28];
    const [coffee, ...others] = habitsIn(
      [
        ...did(weekdays, "06:32", "switch.coffee", "on"),
        ...did([16, 20, 25], "18:00", "light.hall", "on"),
        // Every day, at any time.
        ...range(15, 28).flatMap((day) => did([day], `${8 + (day % 12)}:00`, "fan.office", "on")),
      ],
      NAMES,
      ZONE,
      NOW,
    );
    expect(others).toEqual([]);
    expect(coffee).toMatchObject({ time: "06:30", onlyWeekdays: true, service: "switch.turn_on" });
  });

  it("says nothing in the first week", () => {
    expect(says(did(range(23, 28), "07:00", "switch.coffee", "on"))).toEqual([]);
  });
});

describe("automating a habit", () => {
  let home: FakeHomeAssistant;
  afterEach(() => {
    setHomeFetch(null);
    vi.useRealTimers();
  });

  it("makes the automation only when it's asked to, and takes it away again", async () => {
    home = installFakeHomeAssistant();
    const h = await createHarness({ routes: [homeRoutes] });
    const send = async (path: string, body: object, method: string) => {
      const res = await h.request(path, { ...json(body), method });
      return (await res.json()) as HabitsState & { error?: string };
    };
    const on = { enabled: true, timezone: ZONE };
    expect((await send("/api/habits", on, "PUT")).error).toMatch(/Connect Home Assistant/);
    await send("/api/home", { url: "http://ha.local:8123", token: "good" }, "PUT");
    const before = Object.keys(home.automations).length;
    const { habits } = await send("/api/habits", on, "PUT");
    expect(habits).toHaveLength(1);
    expect(Object.keys(home.automations)).toHaveLength(before);

    const path = `/api/habits/${encodeURIComponent(habits[0]!.id)}`;
    const made = await send(path, { do: "automate" }, "PATCH");
    expect([made.habits.length, made.automated.length]).toEqual([0, 1]);
    expect(Object.values(home.automations).at(-1)).toMatchObject({
      alias: expect.stringMatching(/^Turn on the Coffee Machine at /),
      actions: [{ action: "switch.turn_on", target: { entity_id: ["switch.coffee_machine"] } }],
    });
    const undone = await send(path, { do: "undo" }, "PATCH");
    expect([undone.habits.length, undone.automated.length]).toEqual([1, 0]);
    expect(Object.keys(home.automations)).toHaveLength(before);
    expect((await send(path, { do: "dismiss" }, "PATCH")).habits).toEqual([]);
  });
});
