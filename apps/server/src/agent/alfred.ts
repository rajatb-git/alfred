import path from "node:path";
import { Agent } from "@mastra/core/agent";
import { SKILLS_DIR } from "../config";
import { listFacts } from "../memory/store";
import { createChatModel } from "../models/registry";
import { services } from "../services";
import { readContext } from "./context";
import { buildInstructions, screenNote } from "./instructions";
import { buildTools, describeToolsets } from "./toolsets";

export const ALFRED_AGENT_ID = "alfred";

// Skills are folders of markdown, copied as they are from tradermonty/claude-trading-skills (MIT).
const SKILLS = ["us-stock-analysis", "market-news-analyst", "us-market-bubble-detector"].map(
  (name) => path.join(SKILLS_DIR, name),
);

export function createAlfredAgent(): Agent {
  return new Agent({
    id: ALFRED_AGENT_ID,
    name: "Alfred",
    description: "The owner's private assistant",
    instructions: async ({ requestContext }) => {
      const ctx = readContext(requestContext);
      const [facts, toolsets] = await Promise.all([
        listFacts(services().db),
        describeToolsets(ctx),
      ]);
      const instructions = buildInstructions(ctx, { facts, toolsets });
      return ctx.screen ? [instructions, screenNote(ctx.screen)] : instructions;
    },
    model: ({ requestContext }) => createChatModel(readContext(requestContext).modelId),
    tools: async ({ requestContext }) => buildTools(readContext(requestContext)),
    skills: SKILLS,
  });
}
