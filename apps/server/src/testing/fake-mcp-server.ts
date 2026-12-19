import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { McpFetch } from "../mcp/http";

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
});

/**
 * A stand-in MCP server for tests: a notebook with a tool that reads and one that acts.
 * Notes stick for as long as the fake lives.
 */
export function createFakeMcpServer(options: { token?: string } = {}) {
  const notes = ["Buy stamps", "Call the plumber"];
  const calls: { tool: string; args: Record<string, unknown> }[] = [];

  function build(): McpServer {
    const server = new McpServer(
      { name: "notebook", version: "1.0.0" },
      { instructions: "Notes are short reminders. Read them back word for word." },
    );
    server.registerTool(
      "list_notes",
      { description: "List the notes in the notebook", inputSchema: z.object({}) },
      (args) => {
        calls.push({ tool: "list_notes", args });
        return text(notes);
      },
    );
    server.registerTool(
      "add_note",
      { description: "Add a note to the notebook", inputSchema: z.object({ text: z.string() }) },
      (args) => {
        calls.push({ tool: "add_note", args });
        notes.push(args.text);
        return text({ added: args.text });
      },
    );
    return server;
  }

  const handler = createMcpHandler(() => build());
  const fetcher: McpFetch = async (url, init) => {
    const request = new Request(url, init);
    const auth = request.headers.get("authorization") ?? "";
    if (options.token !== undefined && auth !== `Bearer ${options.token}`) {
      return new Response("401: Unauthorized", { status: 401 });
    }
    return handler.fetch(request);
  };

  return { fetch: fetcher, calls, notes };
}

export type FakeMcpServer = ReturnType<typeof createFakeMcpServer>;
