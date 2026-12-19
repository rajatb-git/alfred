import { describe, expect, it } from "vitest";
import { normaliseMath } from "./math";

describe("normaliseMath", () => {
  it("turns \\( \\) and \\[ \\] into what remark-math reads", () => {
    expect(normaliseMath("Area is \\( \\pi r^2 \\).")).toBe("Area is $$\\pi r^2$$.");
    expect(normaliseMath("So:\n\\[ E = mc^2 \\]\nDone")).toBe("So:\n\n$$\nE = mc^2\n$$\n\nDone");
  });

  it("leaves code and money alone", () => {
    const code = "```js\nconst re = /\\(x\\)/;\n```";
    expect(normaliseMath(code)).toBe(code);
    expect(normaliseMath("Use `\\(a\\)` here")).toBe("Use `\\(a\\)` here");
    expect(normaliseMath("It costs $5, or $10 for two.")).toBe("It costs $5, or $10 for two.");
  });
});
