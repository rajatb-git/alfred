import { describe, expect, it } from "vitest";
import { localStamp, withoutQuotes } from "./format";

describe("email formatting", () => {
  it("cuts the quoted history however the client wrote it", () => {
    expect(withoutQuotes("Yes.\n\nOn Fri, 18 Dec 2026 at 09:00, Mum wrote:\n\n> Lunch at 1?")).toBe(
      "Yes.",
    );
    expect(
      withoutQuotes(
        "Yes.\nOn Fri, 18 Dec 2026 at 09:00, Mum <\nmum@home.example> wrote:\n> Lunch?",
      ),
    ).toBe("Yes.");
    expect(withoutQuotes("Thanks\n-- \nSent from my phone")).toBe("Thanks");
    expect(withoutQuotes("Fine\n\n-----Original Message-----\nFrom: x")).toBe("Fine");
  });

  it("keeps a line that only looks like an attribution", () => {
    expect(withoutQuotes("On Monday Sam wrote: the plan is fine.\nSee you.")).toBe(
      "On Monday Sam wrote: the plan is fine.\nSee you.",
    );
    expect(withoutQuotes("On Monday, Sam wrote:\nthe plan is fine.")).toBe(
      "On Monday, Sam wrote:\nthe plan is fine.",
    );
  });

  it("writes dates in the owner's time zone", () => {
    expect(localStamp("2026-12-19T08:30:00Z", "Europe/London")).toBe("Sat 19 Dec 2026, 08:30");
    expect(localStamp("2026-07-01T23:30:00Z", "Europe/London")).toBe("Thu 2 Jul 2026, 00:30");
    expect(localStamp("not a date", "UTC")).toBe("not a date");
  });
});
