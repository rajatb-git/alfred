import { describe, expect, it } from "vitest";
import {
  dayLabel,
  duration,
  mailDate,
  namesList,
  parsePerson,
  parseWhen,
  splitPeople,
} from "./format";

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
    expect(mailDate(new Date(2026, 11, 21, 9, 14).toISOString(), now)).toBe("09:14");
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
});
