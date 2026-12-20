import { describe, expect, it } from "vitest";
import { duration } from "./InfrastructureSettings";

describe("duration", () => {
  it("says how long in the two largest units", () => {
    expect(duration(30)).toBe("less than a minute");
    expect(duration(60)).toBe("1 minute");
    expect(duration(3 * 3600 + 120)).toBe("3 hours, 2 minutes");
    expect(duration(86_400)).toBe("1 day");
    expect(duration(2 * 86_400 + 3600)).toBe("2 days, 1 hour");
  });
});
