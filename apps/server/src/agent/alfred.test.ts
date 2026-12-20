import { describe, expect, it } from "vitest";
import { createAlfredAgent } from "./alfred";

describe("Alfred's skills", () => {
  it("carries the trading skills, read from their markdown files", async () => {
    const agent = createAlfredAgent();
    const names = (await agent.listSkills()).map((skill) => skill.name).sort();
    expect(names).toEqual([
      "market-news-analyst",
      "us-market-bubble-detector",
      "us-stock-analysis",
    ]);

    const skill = await agent.getSkill("us-stock-analysis");
    expect(skill?.instructions).toContain("Fundamental Analysis");
    expect(skill?.references).toContain("financial-metrics.md");
  });
});
