import { expect, it } from "vitest";
import { dayWritten } from "./new-mail";

it("takes a day only when the email has it, in its own month", () => {
  const email = "Your December bill. Pay by: January 12, 2027";
  expect(dayWritten(email, "2026-12-27", "2027-01-12")).toBe("2027-01-12");
  expect(dayWritten(email, "2026-12-27", "2026-12-12")).toBeUndefined();
  expect(dayWritten(email, "2026-12-27", "2027-01-13")).toBeUndefined();
  // Written another way, there's no month to check.
  expect(dayWritten("Due on the 12th", "2026-12-27", "2026-01-12")).toBe("2027-01-12");
  expect(dayWritten("Due 01/12/2027", "2026-12-27", "2027-01-12")).toBe("2027-01-12");
});
