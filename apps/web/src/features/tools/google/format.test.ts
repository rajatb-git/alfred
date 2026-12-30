import { describe, expect, it } from "vitest";
import {
  dayLabel,
  duration,
  eventSpan,
  mailDate,
  movedSpan,
  namesList,
  parsePerson,
  parseWhen,
  spanFromArgs,
  spanLength,
  spanText,
  splitPeople,
} from "./format";
import { dueLabel } from "./TaskCards";

const now = new Date(2026, 11, 21, 15, 0); // Monday 21 December 2026, 15:00 local

describe("Google card formatting", () => {
  it("reads people the way mail writes them", () => {
    expect(parsePerson("Sam Okafor <sam@x.example>")).toEqual({
      name: "Sam Okafor",
      email: "sam@x.example",
    });
    expect(parsePerson('"Okafor, Sam" <sam@x.example>')).toEqual({
      name: "Okafor, Sam",
      email: "sam@x.example",
    });
    expect(parsePerson("sam@x.example")).toEqual({ email: "sam@x.example" });
    expect(splitPeople('"Okafor, Sam" <sam@x.example>, kim@x.example; Jo <jo@x.example>')).toEqual([
      '"Okafor, Sam" <sam@x.example>',
      "kim@x.example",
      "Jo <jo@x.example>",
    ]);
    expect(splitPeople(["a@x.example", "b@x.example, c@x.example"])).toHaveLength(3);
  });

  it("dates mail like an inbox does", () => {
    expect(mailDate(new Date(2026, 11, 21, 9, 14).toISOString(), now)).toBe("9:14 AM");
    expect(mailDate(new Date(2026, 11, 20, 9, 14).toISOString(), now)).toBe("Yesterday");
    expect(mailDate(new Date(2026, 11, 17, 9, 14).toISOString(), now)).toBe("Thu");
    expect(mailDate(new Date(2026, 10, 2).toISOString(), now)).toBe("2 Nov");
    expect(mailDate(new Date(2025, 10, 2).toISOString(), now)).toBe("2 Nov 2025");
  });

  it("names days relative to today", () => {
    expect(dayLabel(new Date(2026, 11, 21, 23, 0), now)).toBe("Today");
    expect(dayLabel(new Date(2026, 11, 22, 1, 0), now)).toBe("Tomorrow");
    expect(dayLabel(new Date(2026, 11, 23), now)).toBe("Wed 23 Dec");
    expect(dayLabel(new Date(2027, 0, 4), now)).toBe("Mon 4 Jan 2027");
  });

  it("reads tool times the way the server does", () => {
    expect(parseWhen("2026-12-22")).toEqual({ date: new Date(2026, 11, 22), allDay: true });
    expect(parseWhen("2026-12-22T14:00")).toEqual({
      date: new Date(2026, 11, 22, 14, 0),
      allDay: false,
    });
    expect(parseWhen("2026-12-22T14:00:00Z")?.date.toISOString()).toBe("2026-12-22T14:00:00.000Z");
    expect(parseWhen("next week")).toBeUndefined();
  });

  it("says lengths and names in words", () => {
    expect(duration(30)).toBe("30 min");
    expect(duration(90)).toBe("1 hr 30 min");
    expect(duration(120)).toBe("2 hr");
    expect(duration(2880)).toBe("2 days");
    expect(namesList(["Sam"])).toBe("Sam");
    expect(namesList(["Sam", "Kim"])).toBe("Sam and Kim");
    expect(namesList(["Sam", "Kim", "Jo", "Ana"])).toBe("Sam, Kim and 2 others");
  });

  it("previews event times the way the server will set them", () => {
    const meeting = spanFromArgs("2026-12-22T10:00", undefined, 45)!;
    expect(spanText(meeting, now)).toBe("Tomorrow, 10:00 AM to 10:45 AM");
    expect(spanLength(meeting)).toBe("45 min");

    const trip = spanFromArgs("2026-12-23", "2026-12-25", undefined)!;
    expect(spanText(trip, now)).toBe("Wed 23 Dec to Fri 25 Dec");
    expect(spanLength(trip)).toBe("3 days");
    expect(spanText(spanFromArgs("2026-12-21", undefined, undefined)!, now)).toBe("Today, all day");

    // Google's all-day end date is the day after; people mean the last day.
    const bins = eventSpan({ startIso: "2026-12-24", endIso: "2026-12-25", allDay: true });
    expect(spanText(bins, now)).toBe("Thu 24 Dec, all day");

    // Moving only the start keeps the length, as the server does.
    const review = spanFromArgs("2026-12-22T14:00", "2026-12-22T15:30", undefined)!;
    expect(spanText(movedSpan(review, "2026-12-23T09:00"), now)).toBe(
      "Wed 23 Dec, 9:00 AM to 10:30 AM",
    );
    expect(spanText(movedSpan(trip, "2026-12-28"), now)).toBe("Mon 28 Dec to Wed 30 Dec");
    expect(spanText(movedSpan(review, undefined, "2026-12-22T16:00"), now)).toBe(
      "Tomorrow, 2:00 PM to 4:00 PM",
    );
    expect(movedSpan(review)).toBe(review);

    const late = spanFromArgs("2026-12-21T22:00", "2026-12-22T01:00", undefined)!;
    expect(spanText(late, now)).toBe("Today 10:00 PM to Tomorrow 1:00 AM");
  });
});

describe("To-do due dates", () => {
  const now = new Date(2026, 11, 19, 15, 30);

  it("names the nearby days and shows a date for the rest", () => {
    expect(dueLabel("2026-12-19", now)).toBe("today");
    expect(dueLabel("2026-12-20", now)).toBe("tomorrow");
    expect(dueLabel("2026-12-18", now)).toBe("yesterday");
    expect(dueLabel("2026-12-28", now)).toMatch(/28/);
  });
});
