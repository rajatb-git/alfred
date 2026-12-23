import type { McpRunManyResult, McpServerRecord } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { ToolMap } from "../agent/toolsets";
import { needsApproval } from "./policy";

const MOST_CALLS = 100;

type Call = { tool: string } & Record<string, unknown>;

/**
 * One approval for a long list, such as a year of trades. Every call is checked before the owner is
 * asked, and they run in the order given, up to the first that fails.
 */
export function runManyTool(server: McpServerRecord, tools: ToolMap, names: string[]) {
  const toolFor = (name: string) => tools[`${server.id}_${name}`];
  const schemaOf = (name: string) =>
    toolFor(name).inputSchema["~standard"].jsonSchema.input({ target: "draft-07" });
  // Every field of every tool, side by side: small models leave out what isn't spelled out.
  const fields: Record<string, z.ZodType> = {};
  for (const [field, about] of names.flatMap((n) => Object.entries(schemaOf(n).properties ?? {}))) {
    fields[field] ??= z.fromJSONSchema(about as never).optional();
  }

  async function problemsIn(calls: Call[]): Promise<string[]> {
    const problems: string[] = [];
    for (const [i, { tool, ...input }] of calls.entries()) {
      const checked = await toolFor(tool).inputSchema["~standard"].validate(input);
      const wrong = (checked.issues ?? []).map((issue: { message: string }) => issue.message);
      if (toolFor(tool).needsDate && !input.date) wrong.push("it has no date");
      if (wrong.length) problems.push(`Number ${i + 1}, ${tool}: ${wrong.join(", ")}.`);
    }
    return problems;
  }

  return createTool({
    id: `${server.id}_run_many`,
    description: `Do two or more of these in one go, with one approval for them all: ${names.join(", ")}. Always use this for a list, such as trades from a sheet or a statement, never one call each. Put every row in, in the order they happened, up to ${MOST_CALLS} at a time.`,
    inputSchema: z.object({
      calls: z
        .array(z.object({ ...fields, tool: z.enum(names) }))
        .min(1)
        .max(MOST_CALLS),
    }),
    // A list with something wrong in it is turned down below, before the owner is asked.
    requireApproval: async ({ calls }) =>
      calls.some(({ tool }) => needsApproval(server, tool)) && !(await problemsIn(calls)).length,
    execute: async ({ calls }, context): Promise<McpRunManyResult> => {
      const problems = await problemsIn(calls);
      if (problems.length) {
        return {
          ran: 0,
          of: calls.length,
          error: `NOTHING WAS DONE. ${problems.slice(0, 10).join(" ")} Fix these from what the owner gave you and call this again with the whole list. If it isn't there, such as a date, ask them.`,
        };
      }
      for (const [i, { tool, ...input }] of calls.entries()) {
        let failure: string | undefined;
        try {
          if (context?.abortSignal?.aborted) throw new Error("it was stopped");
          const result = await toolFor(tool).execute(input, context);
          const said = result?.content?.map((part: { text?: string }) => part.text).join(" ");
          if (result?.isError || result?.error) failure = said || JSON.stringify(result.error);
        } catch (error) {
          failure = (error as Error).message;
        }
        if (failure === undefined) continue;
        return {
          ran: i,
          of: calls.length,
          error: `${i ? `The first ${i} of ${calls.length} are done, so leave them out next time` : "None are done"}. Number ${i + 1} failed: ${failure}. It and the ones after it weren't done.`,
        };
      }
      return { ran: calls.length, of: calls.length };
    },
  });
}
