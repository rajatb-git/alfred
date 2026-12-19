import { describe, expect, it } from "vitest";
import { zonedToUtc } from "../../lib/zoned-time";
import { FreeTimeError, freeSlots, type Interval, mergeBusy, workingWindows } from "./freebusy";

const TZ = "Europe/London";
const at = (day: number, hour: number, minute = 0, month = 12) =>
  zonedToUtc({ year: 2026, month, day, hour, minute }, TZ);
const span = (start: number, end: number): Interval => ({ start, end });
const hours = { start: "09:00", end: "17:00", days: [1, 2, 3, 4, 5] };
const HOUR = 3_600_000;
const show = (slots: Interval[]) =>
  slots.map(
    (s) =>
      `${new Date(s.start).toISOString().slice(5, 16)}/${new Date(s.end).toISOString().slice(11, 16)}`,
  );

describe("free time", () => {
  it("joins busy spans that overlap or touch", () => {
    expect(mergeBusy([span(5, 8), span(1, 3), span(3, 4), span(7, 10), span(12, 12)])).toEqual([
      span(1, 4),
      span(5, 10),
    ]);
  });

  it("finds time free in two calendars, inside working hours", () => {
    const work = [span(at(21, 9), at(21, 10, 30)), span(at(21, 16, 30), at(21, 18))];
    const home = [span(at(21, 10), at(21, 12)), span(at(22, 13), at(22, 13, 30))];
    // Saturday 19th to Wednesday 23rd: the weekend has no working hours.
    const slots = freeSlots([...work, ...home], span(at(19, 0), at(23, 0)), HOUR, hours, TZ);
    expect(show(slots)).toEqual(["12-21T12:00/16:30", "12-22T09:00/13:00", "12-22T13:30/17:00"]);
  });

  it("drops gaps shorter than the meeting and starts on a quarter hour", () => {
    const busy = [span(at(21, 9), at(21, 10, 7)), span(at(21, 11), at(21, 17))];
    expect(show(freeSlots(busy, span(at(21, 0), at(22, 0)), 45 * 60_000, hours, TZ))).toEqual([
      "12-21T10:15/11:00",
    ]);
    expect(freeSlots(busy, span(at(21, 0), at(22, 0)), HOUR, hours, TZ)).toEqual([]);
  });

  it("follows the clocks when they change", () => {
    // British Summer Time starts on Sunday 29 March: Monday's 09:00 is 08:00 UTC.
    const windows = workingWindows(span(at(27, 0, 0, 3), at(31, 0, 0, 3)), hours, TZ);
    expect(show(windows)).toEqual(["03-27T09:00/17:00", "03-30T08:00/16:00"]);
  });

  it("uses the whole range when hours don't matter, and starts no earlier than asked", () => {
    const range = span(at(21, 22, 10), at(22, 2));
    expect(show(freeSlots([span(at(21, 23), at(22, 0))], range, 30 * 60_000, null, TZ))).toEqual([
      "12-21T22:15/23:00",
      "12-22T00:00/02:00",
    ]);
  });

  it("explains working hours it can't use", () => {
    expect(() => workingWindows(span(0, HOUR), { ...hours, end: "08:00" }, TZ)).toThrow(
      FreeTimeError,
    );
    expect(() => workingWindows(span(0, HOUR), { ...hours, start: "9am" }, TZ)).toThrow(/24-hour/);
  });
});
