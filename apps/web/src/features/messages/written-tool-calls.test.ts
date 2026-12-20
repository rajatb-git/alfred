import { describe, expect, it } from "vitest";
import { catchWrittenToolCalls } from "./written-tool-calls";

const NOTE =
  "> Alfred wrote out a call to `gmail_send` instead of making it, so nothing was done. Ask again, or pick a model that's better with tools.";

describe("tool calls a model writes out as text", () => {
  it("replaces a <tool_call> block with a note", () => {
    const text =
      'Sending it now.\n<tool_call>\n{"name": "gmail_send", "arguments": {"to": "sam@example.com"}}\n</tool_call>';
    expect(catchWrittenToolCalls(text)).toBe(`Sending it now.\n${NOTE}`);
  });

  it("replaces a fenced or bare JSON call with a note", () => {
    const fenced = '```json\n{"name": "gmail_send", "parameters": {"to": "sam@example.com"}}\n```';
    expect(catchWrittenToolCalls(fenced)).toBe(NOTE);
    expect(catchWrittenToolCalls('{"name": "gmail_send", "arguments": {}}')).toBe(NOTE);
  });

  it("leaves other JSON and ordinary text alone", () => {
    const json = '```json\n{"name": "Sam", "age": 4}\n```';
    expect(catchWrittenToolCalls(json)).toBe(json);
    expect(catchWrittenToolCalls("The name and arguments were fine.")).toBe(
      "The name and arguments were fine.",
    );
  });
});
