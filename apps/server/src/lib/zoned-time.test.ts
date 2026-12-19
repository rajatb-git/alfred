import { describe, expect, it } from "vitest";
import { localDay, parseWhen, WhenError, zonedToUtc } from "./zoned-time";

const iso = (ms: number) => new Date(ms).toISOString();

describe("zoned time", () => {
  it("finds the instant of a wall-clock time, either side of a clock change", () => {
    expect(iso(zonedToUtc({ year: 2026, month: 12, day: 21, hour: 9 }, "Europe/London"))).toBe(
      "2026-12-21T09:00:00.000Z",
    );
    expect(iso(zonedToUtc({ year: 2026, month: 7, day: 1, hour: 9 }, "Europe/London"))).toBe(
      "2026-07-01T08:00:00.000Z",
    );
    expect(iso(zonedToUtc({ year: 2026, month: 12, day: 21, hour: 9 }, "America/New_York"))).toBe(
      "2026-12-21T14:00:00.000Z",
    );
    expect(iso(zonedToUtc({ year: 2026, month: 12, day: 21, hour: 9 }, "Asia/Kathmandu"))).toBe(
      "2026-12-21T03:15:00.000Z",
    );
    // 01:30 doesn't happen on 29 March in London; it lands just after the gap.
    expect(
      iso(zonedToUtc({ year: 2026, month: 3, day: 29, hour: 1, minute: 30 }, "Europe/London")),
    ).toBe("2026-03-29T01:30:00.000Z");
    // 01:30 happens twice on 25 October; the first one wins.
    expect(
      iso(zonedToUtc({ year: 2026, month: 10, day: 25, hour: 1, minute: 30 }, "Europe/London")),
    ).toBe("2026-10-25T00:30:00.000Z");
  });

  it("reads times the way the owner means them", () => {
    expect(iso(parseWhen("2026-12-21T14:00", "Europe/Paris").ms)).toBe("2026-12-21T13:00:00.000Z");
    expect(parseWhen("2026-12-21", "Europe/Paris")).toEqual({
      ms: Date.parse("2026-12-20T23:00:00Z"),
      date: { year: 2026, month: 12, day: 21 },
    });
    expect(iso(parseWhen("2026-12-21T14:00:00+05:00", "Europe/Paris").ms)).toBe(
      "2026-12-21T09:00:00.000Z",
    );
    expect(iso(parseWhen("2026-12-21T14:00:00Z", "Europe/Paris").ms)).toBe(
      "2026-12-21T14:00:00.000Z",
    );
    expect(() => parseWhen("next tuesday", "UTC")).toThrow(WhenError);
  });

  it("names a day", () => {
    expect(localDay({ year: 2026, month: 12, day: 20 })).toBe("Sun 20 Dec 2026");
  });
});
