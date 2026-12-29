import { expect, it } from "vitest";
import { rightTime } from "./said-when";

// Tuesday, December 29, 2:39 AM in Chicago.
const NIGHT = Date.parse("2026-12-29T08:39:00Z");
const MORNING = Date.parse("2026-12-29T15:00:00Z");
const right = (said: string, at: string, now = MORNING) =>
  rightTime(said, at, now, "America/Chicago")?.at;

it("puts a day right that isn't the one they said", () => {
  const said = "remind me to call Tom's parents on Thursday at 4 PM";
  expect(rightTime(said, "2026-12-30T16:00", MORNING, "America/Chicago")).toEqual({
    at: "2026-12-31T16:00",
    why: "they said Thursday",
  });
  expect(right("remind me tomorrow at 9", "2026-12-29T21:00")).toBe("2026-12-30T21:00");
  for (const [said, at] of [
    ["remind me on Thursday at 4 PM", "2026-12-31T16:00"],
    ["next thursday at 4pm", "2027-01-07T16:00"],
    ["remind me tomorrow at 9 about Thursday's lesson", "2026-12-30T09:00"],
    ["remind me at 3 to get ready for Friday", "2026-12-29T15:00"],
    ["remind me in an hour about the slides for Thursday", "2026-12-29T10:00"],
    ["on Jan 5 at 8am, before Thursday", "2027-01-05T08:00"],
    ["remind me tonight at 1 am", "2026-12-30T01:00"],
    ["take the bins out every week", "2027-01-02T09:00"],
  ] as const) {
    expect(right(said, at), said).toBeUndefined();
  }
  // At night, tomorrow is often the day that has just begun.
  expect(right("tomorrow at 8", "2026-12-29T08:00", NIGHT)).toBeUndefined();
});

it("puts a sum right, by the times they gave", () => {
  const dose =
    "im on a night shift. my mum gave him 5ml calpol at quarter past 1. he cant have any more for 4 hours at least. can you remind me when he can have the next one";
  const again = "he had it at quarter past 1, so 4 hours is quarter past 5";
  for (const said of [dose, again]) {
    for (const wrong of ["06:39", "05:45", "17:39"]) {
      expect(right(said, `2026-12-29T${wrong}`, NIGHT), said).toBe("2026-12-29T05:15");
    }
    expect(right(said, "2026-12-29T05:15", NIGHT)).toBeUndefined();
  }
  // What has passed today is tomorrow's.
  expect(right("remind me at 8:45 am", "2026-12-29T09:45")).toBe("2026-12-30T08:45");
  for (const [said, at] of [
    ["remind me at 6 to take the bins out", "2026-12-29T18:00"],
    ["at half past seven", "2026-12-29T19:30"],
    ["ten to 5 pm", "2026-12-29T16:50"],
    ["remind me in two hours", "2026-12-29T11:00"],
    ["in 20 minutes, not at 5", "2026-12-29T09:21"],
    ["half an hour before the 3 PM meeting", "2026-12-29T14:30"],
    ["before my 3pm meeting, print the slides", "2026-12-29T14:45"],
    ["remind me tonight about the 3pm meeting", "2026-12-29T20:00"],
    ["remind me to water the plants", "2026-12-29T18:00"],
    ["an hour and a half after 4", "2026-12-29T17:30"],
  ] as const) {
    expect(right(said, at), said).toBeUndefined();
  }
});
