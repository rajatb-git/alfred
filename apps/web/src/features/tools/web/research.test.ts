import { describe, expect, it } from "vitest";
import { researchSteps } from "./research";

const states = (steps: ReturnType<typeof researchSteps>) => steps.map((s) => s.state);

describe("research steps", () => {
  it("starts on planning before any progress arrives", () => {
    const steps = researchSteps({ messageRunning: true, stopped: false });
    expect(states(steps)).toEqual(["active", "pending", "pending", "pending"]);
  });

  it("follows the reading stage and names the page", () => {
    const steps = researchSteps({
      progress: {
        stage: "reading",
        message: "Reading How temperature changes fermentation",
        current: "https://kitchen-science.example/x",
        queries: ["a", "b", "c"],
        sources: [{ url: "https://a.example", title: "A" }],
        done: 1,
        total: 4,
      },
      messageRunning: true,
      stopped: false,
    });
    expect(states(steps)).toEqual(["done", "done", "active", "pending"]);
    expect(steps[0]!.label).toBe("Planned 3 searches");
    expect(steps[2]!.label).toBe("Reading How temperature changes fermentation");
  });

  it("keeps writing open until the message finishes", () => {
    const result = {
      question: "q",
      queries: ["a"],
      sources: [{ n: 1, title: "A", url: "https://a.example", excerpt: "x" }],
    };
    expect(states(researchSteps({ result, messageRunning: true, stopped: false }))).toEqual([
      "done",
      "done",
      "done",
      "active",
    ]);
    const finished = researchSteps({ result, messageRunning: false, stopped: false });
    expect(states(finished)).toEqual(["done", "done", "done", "done"]);
    expect(finished[2]!.label).toBe("Read 1 source");
  });

  it("marks the step that failed", () => {
    const steps = researchSteps({
      progress: { stage: "searching", message: "Searching the web", done: 0, total: 3 },
      result: { question: "q", error: "The searches found nothing.", sources: [] },
      messageRunning: false,
      stopped: false,
    });
    expect(states(steps)).toEqual(["done", "failed", "pending", "pending"]);
    expect(steps[1]!.label).toBe("Stopped: The searches found nothing.");
  });

  it("marks a stopped run on the step it reached", () => {
    const steps = researchSteps({
      progress: { stage: "planning", message: "Planning the searches" },
      messageRunning: false,
      stopped: true,
    });
    expect(states(steps)).toEqual(["failed", "pending", "pending", "pending"]);
  });
});
