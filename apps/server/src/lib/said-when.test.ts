import { expect, it } from "vitest";
import { unlikeSaid } from "./said-when";

// Tuesday, December 29, 2:39 AM in Chicago.
const NIGHT = Date.parse("2026-12-29T08:39:00Z");
const MORNING = Date.parse("2026-12-29T15:00:00Z");
const check = (said: string, at: string, now = MORNING) =>
  unlikeSaid(said, at, now, "America/Chicago");

it("catches a day that isn't the one they said", () => {
  expect(check("remind me to call Tom's parents on Thursday at 4 PM", "2026-12-30T16:00")).toBe(
    "They said Thursday, which is 2026-12-31. 2026-12-30 is a Wednesday.",
  );
  expect(check("remind me tomorrow at 9", "2026-12-29T21:00")).toMatch(/^They said tomorrow/);
  for (const [said, at] of [
    ["remind me on Thursday at 4 PM", "2026-12-31T16:00"],
    ["next thursday at 4pm", "2027-01-07T16:00"],
    ["remind me tomorrow at 9 about Thursday's lesson", "2026-12-30T09:00"],
    ["on Jan 5 at 8am, before Thursday", "2027-01-05T08:00"],
    ["remind me tonight at 1 am", "2026-12-30T01:00"],
    ["take the bins out every week", "2027-01-02T09:00"],
  ] as const) {
    expect(check(said, at), said).toBeUndefined();
  }
  // At night, tomorrow is often the day that has just begun.
  expect(check("tomorrow at 8", "2026-12-29T08:00", NIGHT)).toBeUndefined();
});

it("catches a sum that went wrong, in the times they gave", () => {
  const dose =
    "im on a night shift. my mum gave him 5ml calpol at quarter past 1. he cant have any more for 4 hours at least. can you remind me when he can have the next one";
  expect(check(dose, "2026-12-29T06:39", NIGHT)).toBe(
    "06:39 doesn't fit the times they gave. Counted from those it's 05:15.",
  );
  expect(check(dose, "2026-12-29T05:15", NIGHT)).toBeUndefined();
  const again = "he had it at quarter past 1, so 4 hours is quarter past 5";
  expect(check(again, "2026-12-29T05:39", NIGHT)).toMatch(/it's 05:15\.$/);
  expect(check(again, "2026-12-29T05:15", NIGHT)).toBeUndefined();
  for (const [said, at] of [
    ["remind me at 6 to take the bins out", "2026-12-29T18:00"],
    ["at half past seven", "2026-12-29T19:30"],
    ["ten to 5 pm", "2026-12-29T16:50"],
    ["remind me in two hours", "2026-12-29T11:00"],
    ["in 20 minutes, not at 5", "2026-12-29T09:21"],
    ["half an hour before the 3 PM meeting", "2026-12-29T14:30"],
    ["remind me tonight about the 3pm meeting", "2026-12-29T20:00"],
    ["remind me to water the plants", "2026-12-29T18:00"],
    ["an hour and a half after 4", "2026-12-29T17:30"],
  ] as const) {
    expect(check(said, at), said).toBeUndefined();
  }
  expect(check("remind me at 8:45", "2026-12-29T09:45")).toMatch(/it's 20:45\.$|it's 08:45\.$/);
});
