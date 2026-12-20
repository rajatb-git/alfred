import { describe, expect, it } from "vitest";
import { skillLine } from "./SkillCard";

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
