import { describe, expect, it } from "vitest";
import { waitReason } from "./Waiting";

describe("waitReason", () => {
  it("names another chat first, then a model loading, then a long read", () => {
    expect(waitReason("Qwen3", ["qwen3"], "qwen3", 1)).toBe(
      "Ollama is still writing in another chat, which can hold this reply up.",
    );
    expect(waitReason("Qwen3", [], "qwen3", 2)).toContain("2 other chats");
    expect(waitReason("Qwen3", ["other"], "qwen3", 0)).toBe(
      "Qwen3 is loading into memory first, which can take a minute.",
    );
    expect(waitReason("Qwen3", ["qwen3"], "qwen3", 0)).toMatch(/^Qwen3 is loaded and reading/);
  });

  it("falls back to the general reason when Ollama can't say", () => {
    expect(waitReason("Qwen3", null, "qwen3", 0)).toMatch(/^A model that hasn't been used/);
  });
});
