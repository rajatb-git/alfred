import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { registerToolset } from "../agent/toolsets";
import { services } from "../services";
import { addFact, deleteFact } from "./store";

export const rememberTool = createTool({
  id: TOOL.remember,
  description:
    "Save a lasting fact or preference about the owner so you remember it in future conversations.",
  inputSchema: z.object({
    fact: z.string().min(3).describe("One short sentence, written about the owner in third person"),
    category: z
      .enum(["person", "preference", "work", "home", "contacts", "accounts", "other"])
      .optional(),
  }),
  execute: async ({ fact, category }) => {
    const result = await addFact(services().db, fact, category);
    return { saved: result.created, id: result.fact.id, fact: result.fact.fact };
  },
});

export const forgetTool = createTool({
  id: TOOL.forget,
  description: "Forget a saved fact about the owner, by the id shown in brackets after it.",
  inputSchema: z.object({ id: z.string() }),
  execute: async ({ id }) => ({ forgotten: await deleteFact(services().db, id) }),
});

registerToolset({
  id: "memory",
  describe: () => "remember / forget: keep or drop lasting facts about the owner.",
  tools: () => ({ [TOOL.remember]: rememberTool, [TOOL.forget]: forgetTool }),
});
