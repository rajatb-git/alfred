import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { registerToolset } from "../agent/toolsets";
import { services } from "../services";
import { addFact, deleteFact } from "./store";

const CATEGORIES = ["person", "preference", "work", "home", "contacts", "accounts"];
/** What small models file away here, and then say they've noted, though it does nothing. */
const ELSEWHERE =
  /^(returns?|tax|bills?|packages?|reminders?|tasks?|calendar|trips?|spending|budgets?)$/i;

const rememberTool = createTool({
  id: TOOL.remember,
  description:
    "Save a lasting fact or preference about the owner so you remember it in future conversations. Not for anything with a date or an amount, such as a purchase they can return, a bill or a tax form: use_tools has a group for each of those.",
  inputSchema: z.object({
    fact: z.string().min(3).describe("One short sentence, written about the owner in third person"),
    category: z
      .string()
      .optional()
      .describe(`One of ${CATEGORIES.join(", ")} or other`),
  }),
  execute: async ({ fact, category }) => {
    if (category && ELSEWHERE.test(category)) {
      return {
        error: `Nothing is saved yet. Memory isn't for this: call use_tools for ${category.toLowerCase()}, then the tool there that writes it down.`,
      };
    }
    const known = category && CATEGORIES.includes(category) ? category : "other";
    const result = await addFact(services().db, fact, known);
    return { saved: result.created, id: result.fact.id, fact: result.fact.fact };
  },
});

const forgetTool = createTool({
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
