import { describe, expect, it } from "vitest";
import { readableResult } from "./toolkit";

describe("tool results the cards show", () => {
  it("turns a tool call the model filled in wrong into a sentence", () => {
    const mastra = {
      error: true,
      message:
        "Tool input validation failed for tasks_update. Please fix the following errors and try again:\n- taskId: Required\n\nProvided arguments: {}",
    };
    expect(readableResult(mastra)).toMatchObject({
      error: "Alfred asked for this the wrong way, so nothing was done. It can try again.",
    });
  });

  it("leaves other results as they are", () => {
    const failed = { error: 'no task list called "Garden"' };
    expect(readableResult(failed)).toBe(failed);
    expect(readableResult(undefined)).toBeUndefined();
  });
});
