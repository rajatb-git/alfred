import { describe, expect, it } from "vitest";
import { copyLabel } from "./markdown-text";

describe("copyLabel", () => {
  it("names the language and how the block starts, so each button is told apart", () => {
    expect(copyLabel("python", "def total(xs):\n    return sum(xs)")).toBe(
      "Copy python code starting def total(xs):",
    );
    expect(copyLabel("ts", `const message = "${"a".repeat(40)}";`)).toBe(
      'Copy ts code starting const message = "aaaaaaaaaaaaa…',
    );
    expect(copyLabel(undefined, "")).toBe("Copy code");
  });
});
