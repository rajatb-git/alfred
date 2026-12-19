import { describe, expect, it } from "vitest";
import { contextUse, replyTiming } from "./meta";

describe("replyTiming", () => {
  it("says nothing until the reply has finished", () => {
    expect(replyTiming(undefined)).toBeNull();
    expect(replyTiming({ modelId: "m" })).toBeNull();
  });

  it("counts speed from the first word, not from sending", () => {
    const timing = replyTiming({
      durationMs: 3000,
      firstTokenMs: 1000,
      usage: { inputTokens: 1200, outputTokens: 80, reasoningTokens: 20 },
    });
    expect(timing?.summary).toBe("3.0s, 40 tokens/s");
    expect(timing?.details).toEqual([
      { label: "First word after", value: "1.0s" },
      { label: "Whole reply", value: "3.0s" },
      { label: "Read", value: `${(1200).toLocaleString()} tokens` },
      { label: "Wrote", value: "80 tokens" },
      { label: "Of which thinking", value: "20 tokens" },
    ]);
  });

  it("rounds long replies to whole seconds and leaves out unknown speed", () => {
    expect(replyTiming({ durationMs: 42_400 })?.summary).toBe("42s");
  });
});

describe("contextUse", () => {
  it("needs both the window and what's used", () => {
    expect(contextUse({ contextLength: 8192 })).toBeNull();
    expect(contextUse({ contextTokens: 100 })).toBeNull();
  });

  it("grades how full the window is", () => {
    expect(contextUse({ contextLength: 1000, contextTokens: 100 })).toMatchObject({
      ratio: 0.1,
      level: "fine",
    });
    expect(contextUse({ contextLength: 1000, contextTokens: 750 })?.level).toBe("filling");
    const full = contextUse({ contextLength: 1000, contextTokens: 1200 });
    expect(full).toMatchObject({ ratio: 1, level: "full" });
    expect(full?.sentence).toContain("(100%)");
  });
});
