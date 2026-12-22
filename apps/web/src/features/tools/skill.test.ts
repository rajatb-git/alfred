import { describe, expect, it } from "vitest";
import { skillLine } from "./SkillCard";
import { useToolsLine } from "./UseToolsCard";

describe("skillLine", () => {
  it("names the skill in plain words", () => {
    expect(skillLine("skill", { name: "us-stock-analysis" }, true)).toBe(
      "Read the stock analysis skill",
    );
    expect(skillLine("skill", { name: "skills/market-news-analyst" }, false)).toBe(
      "Reading the market news skill",
    );
    expect(
      skillLine(
        "skill_read",
        { skillName: "us-stock-analysis", path: "references/fundamental-analysis.md" },
        true,
      ),
    ).toBe("Read the stock analysis skill's notes on fundamental analysis");
    expect(skillLine("skill_search", { query: "valuation" }, true)).toBe(
      'Looked through the skills for "valuation"',
    );
  });
});

describe("useToolsLine", () => {
  it("names the tools Alfred loaded in plain words", () => {
    expect(useToolsLine(["gmail"], true)).toBe("Used the mail tools");
    expect(useToolsLine(["calendar", "tasks"], false)).toBe("Using the calendar and to-do tools");
    expect(useToolsLine(["portfolio dashboard"], true)).toBe("Used the portfolio dashboard tools");
    // The name streams in a moment after the call starts.
    expect(useToolsLine([], false)).toBe("Using more tools");
  });
});
