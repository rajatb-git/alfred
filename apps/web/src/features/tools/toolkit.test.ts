import { render, screen } from "@testing-library/react";
import { createElement, type ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { alfredToolkit, CardGuard, readableResult } from "./toolkit";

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

function Broken(): ReactElement {
  throw new Error("reading '0'");
}

describe("tool cards", () => {
  const card = (name: string) =>
    alfredToolkit[name]?.render as unknown as (props: Record<string, unknown>) => ReactElement;

  it("draws a Home Assistant call the model filled in wrong as a problem, not a crash", () => {
    const props = {
      toolName: "home_call_service",
      toolCallId: "call_1",
      args: { service: "light.turn_on", entity_id: "light.kitchen" },
      result: { error: true, message: "Tool input validation failed for home_call_service." },
      status: { type: "complete" },
    };
    render(createElement(card("home_call_service"), props));
    expect(screen.getByText(/Couldn't do that/)).toBeTruthy();
  });

  it("shows a card that can't be drawn as a short note, and leaves the rest of the page", () => {
    render(createElement(CardGuard, null, createElement(Broken)));
    expect(screen.getByText("This step couldn't be shown.")).toBeTruthy();
  });
});
