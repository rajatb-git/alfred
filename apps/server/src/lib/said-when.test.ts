import { expect, it } from "vitest";
import { daysLeftOut, doubtAbout } from "./said-when";

// Tuesday, December 29, 2:39 AM and 9 AM in Chicago.
const NIGHT = Date.parse("2026-12-29T08:39:00Z");
const MORNING = Date.parse("2026-12-29T15:00:00Z");
const doubt = (said: string, at: string, now = MORNING, repeats = false) =>
  doubtAbout(said, at, repeats, now, "America/Chicago");

it("doubts a day or a time that nobody said", () => {
  expect(doubt("remind me to call Tom's parents on Thursday at 4 PM", "2026-12-30T16:00")).toBe(
    "Thursday was asked for, and 2026-12-30 is a Wednesday. The next Thursday is 2026-12-31.",
  );
  const dose =
    "im on a night shift. my mum gave him 5ml calpol at quarter past 1. he cant have any more for 4 hours at least. can you remind me when he can have the next one";
  for (const wrong of ["06:39", "05:45", "05:39"]) {
    expect(doubt(dose, `2026-12-29T${wrong}`, NIGHT)).toMatch(/^0\d:\d\d is none of the times/);
  }
  for (const [said, at] of [
    ["remind me tomorrow at 9 to call mom", "2026-12-29T21:00"],
    ["remind me Friday to pay rent", "2026-12-29T17:00"],
    ["remind me at 4 to get Emma", "2026-12-29T21:00"],
    ["remind me in three hours to check the slow cooker", "2026-12-29T17:00"],
    ["remind me at half past 7", "2026-12-29T19:15"],
  ] as const) {
    expect(doubt(said, at), said).toBeTruthy();
  }
  expect(doubt("remind me on Thursday to call them", "2026-12-31T16:00", MORNING, true)).toMatch(
    /coming round again/,
  );
});

it("leaves alone what fits, in the many ways people say it", () => {
  for (const [said, at, now] of [
    ["remind me to call Tom's parents on Thursday at 4 PM", "2026-12-31T16:00"],
    ["mum gave it at quarter past 1, so 4 hours is quarter past 5", "2026-12-29T05:15", NIGHT],
    ["remind me the day after tomorrow at 9 to call the vet", "2026-12-31T09:00"],
    ["not tomorrow, Thursday", "2026-12-31T09:00"],
    ["remind me Saturday to return the shoes I bought today", "2027-01-02T09:00"],
    ["remind me at 6 that the meeting on Friday was moved", "2026-12-29T18:00"],
    ["change my 6 o'clock reminder to 7", "2026-12-29T19:00"],
    ["change the 12 o'clock one to 3", "2026-12-29T15:00"],
    ["remind me at 5, actually make it 6", "2026-12-29T18:00"],
    ["remind me at 3 to leave for the dentist at 4", "2026-12-29T15:00"],
    ["the pharmacy closes at 9, remind me at 8 to go", "2026-12-29T20:00"],
    ["every day at 8 and 2 to give Leo his antibiotic", "2026-12-29T14:00"],
    ["I gave him the drops at 9, again in two and a half hours", "2026-12-29T11:30"],
    ["in an hour and 45 minutes", "2026-12-29T10:45"],
    ["remind me at six forty five to take the chicken out", "2026-12-29T18:45"],
    ["remind me at half 7", "2026-12-29T19:30"],
    ["remind me ten minutes before 5", "2026-12-29T16:50"],
    ["remind me tonight about the 3pm meeting", "2026-12-29T20:00"],
    ["remind me to water the plants", "2026-12-29T18:00"],
    ["tomorrow at 8", "2026-12-29T08:00", NIGHT],
  ] as const) {
    expect(doubt(said, at, now), said).toBeUndefined();
  }
  for (const said of [
    "on Fridays at 8",
    "on Friday nights at 8",
    "on Monday, Tuesday and Friday",
  ]) {
    expect(doubt(said, "2027-01-01T20:00", MORNING, true), said).toBeUndefined();
  }
});

it("knows which days are left out, and only those", () => {
  for (const [said, days] of [
    ["every weekday, except on the days I'm in court, which is Thursdays.", [4]],
    ["every day but Sunday", [0]],
    ["every day except weekends", [0, 6]],
    ["every day, apart from Saturday and Sunday", [6, 0]],
    ["every weekday, just not on Wednesdays", [3]],
    ["every day except Saturdays because on Sunday I still work", [6]],
    ["every weekday at 7 to walk the dog, I'm not on call this Monday", []],
    ["every day at 8 to call mom", []],
  ] as const) {
    expect(daysLeftOut(said), said).toEqual(days);
  }
});
