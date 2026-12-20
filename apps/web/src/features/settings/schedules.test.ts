import { describe, expect, it } from "vitest";
import { describeSchedule } from "./SchedulesSettings";

describe("describeSchedule", () => {
  it("says when each kind of schedule runs", () => {
    expect(describeSchedule({ repeat: "weekdays", time: "07:30", weekday: 1 })).toMatch(
      /^Weekdays at 7:30\sAM$/,
    );
    expect(describeSchedule({ repeat: "week", time: "18:00", weekday: 5 })).toMatch(
      /^Fridays at 6:00\sPM$/,
    );
    expect(describeSchedule({ repeat: "day", time: "07:30", weekday: 1 })).toMatch(/^Every day at/);
    expect(describeSchedule({ repeat: "hour", time: "00:15", weekday: 1 })).toBe(
      "Every hour, 15 minutes past",
    );
    expect(describeSchedule({ repeat: "hour", time: "00:00", weekday: 1 })).toBe(
      "Every hour, on the hour",
    );
  });
});
