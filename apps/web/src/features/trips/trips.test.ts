import type { TripRecord } from "@alfred/shared";
import { describe, expect, it } from "vitest";
import { countdown, daysOf, degrees, entriesFor, gapsIn } from "./format";
import { tripsRouteOf } from "./route";

const dates = { startsOn: "2027-06-02", endsOn: "2027-06-04" };
const at = (day: string) => new Date(`${day}T22:30:00`);

describe("a trip's dates", () => {
  it("counts down to it, through it, and past it", () => {
    expect(countdown(dates, at("2027-05-01"))).toBe("In 32 days");
    expect(countdown(dates, at("2027-06-01"))).toBe("Tomorrow");
    expect(countdown(dates, at("2027-06-02"))).toBe("Day 1 of 3");
    expect(countdown(dates, at("2027-06-04"))).toBe("Day 3 of 3");
    expect(countdown(dates, at("2027-06-05"))).toBe("Over");
    expect(daysOf(dates)).toEqual(["2027-06-02", "2027-06-03", "2027-06-04"]);
  });

  it("notices a night with nowhere to stay, and no way back", () => {
    const booking = (kind: string, start: string, end?: string, title = kind) =>
      ({ id: title, kind, title, start, end }) as TripRecord["bookings"][number];
    const trip = { startsOn: "2027-01-04", endsOn: "2027-01-07" };
    const out = booking("flight", "2027-01-04T17:30", "2027-01-04T20:45", "UA 1200");
    const hotel = booking("stay", "2027-01-05T15:00", "2027-01-07");
    expect(gapsIn({ ...trip, bookings: [out, hotel] })).toEqual({
      "2027-01-04": "Nowhere to stay this night yet",
      "2027-01-07": "No way back booked yet",
    });
    // Two planes to get there are still only the way there.
    const second = booking("flight", "2027-01-04T23:00", undefined, "UA 88");
    expect(gapsIn({ ...trip, bookings: [out, second] })).toEqual({
      "2027-01-07": "No way back booked yet",
    });
    const back = booking("flight", "2027-01-07T18:00", undefined, "UA 1201");
    const first = booking("stay", "2027-01-04", "2027-01-05", "Inn");
    expect(gapsIn({ ...trip, bookings: [out, first, hotel, back] })).toEqual({});
    // Staying with friends isn't booked, and neither is driving there.
    expect(gapsIn({ ...trip, bookings: [out, back] })).toEqual({});
    expect(gapsIn({ ...trip, bookings: [] })).toEqual({});
  });

  it("puts a day's bookings in order, with check-out and then the ideas", () => {
    const trip = {
      bookings: [
        { id: "s", kind: "stay", title: "Hotel", start: "2027-06-02T15:00", end: "2027-06-04" },
        { id: "f", kind: "flight", title: "AA 48", start: "2027-06-04T18:10" },
      ],
      page: {
        sections: [
          {
            id: "p",
            title: "Plan",
            kind: "plan",
            items: [{ id: "i", title: "Tram", day: "2027-06-04" }],
          },
        ],
      },
    } as unknown as TripRecord;
    expect(entriesFor(trip, "2027-06-02").map((e) => e.type)).toEqual(["booking"]);
    expect(entriesFor(trip, "2027-06-03")).toEqual([]);
    expect(entriesFor(trip, "2027-06-04").map((e) => e.type)).toEqual([
      "checkout",
      "booking",
      "idea",
    ]);
  });

  it("shows temperatures the way they're read at home", () => {
    expect(degrees(20, "en-US")).toBe("68°");
    expect(degrees(20, "en-GB")).toBe("20°");
  });
});

describe("tripsRouteOf", () => {
  it("knows the list, a trip, and everything else", () => {
    expect(tripsRouteOf("/trips")).toEqual({ id: undefined });
    expect(tripsRouteOf("/trips/trip_ab12/")).toEqual({ id: "trip_ab12" });
    expect(tripsRouteOf("/chat/trips")).toBeNull();
  });
});
