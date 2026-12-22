import type { PackageRecord } from "@alfred/shared";
import { describe, expect, it } from "vitest";
import { packageLine } from "./PackageList";

const now = new Date("2026-12-22T21:30:00");
const line = (item: Partial<PackageRecord>) =>
  packageLine({ status: "shipped", updatedAt: "2026-12-21T12:00:00", ...item } as never, now);

describe("packageLine", () => {
  it("says when a package is due, by the owner's own day", () => {
    expect(line({ status: "ordered" })).toBe("Ordered");
    expect(line({ status: "out_for_delivery", expected: "2026-12-22" })).toBe(
      "Out for delivery, due today",
    );
    expect(line({ expected: "2026-12-23" })).toBe("On its way, due tomorrow");
    expect(line({ expected: "2026-12-20" })).toMatch(/^On its way, was due .*20/);
    expect(line({ status: "delivered", expected: "2026-12-20" })).toMatch(/^Delivered .*21/);
  });
});
