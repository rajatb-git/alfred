import { describe, expect, it } from "vitest";
import { humanise, parseMcpToolName, resultText } from "./format";

describe("MCP tool names", () => {
  it("splits a namespaced tool into its server and tool", () => {
    expect(parseMcpToolName("mcp_ab12CD34_add_note")).toEqual({
      serverId: "mcp_ab12CD34",
      tool: "add_note",
    });
    expect(parseMcpToolName("mcp_ab12CD34_listNotes")?.tool).toBe("listNotes");
    expect(parseMcpToolName("gmail_search")).toBeNull();
  });
});

describe("MCP results", () => {
  it("reads the text an MCP tool answered with", () => {
    expect(resultText({ content: [{ type: "text", text: "hi" }] })).toEqual({
      text: "hi",
      isError: false,
    });
    expect(resultText({ content: [{ type: "text", text: "no" }], isError: true })?.isError).toBe(
      true,
    );
    expect(resultText(undefined)).toBeUndefined();
  });

  it("reads names people can say", () => {
    expect(humanise("good_night")).toBe("Good night");
    expect(humanise("listNotes")).toBe("List notes");
  });
});
