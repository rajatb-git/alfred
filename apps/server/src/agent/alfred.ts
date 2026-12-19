import { Agent } from "@mastra/core/agent";
import { listFacts } from "../memory/store";
import { createChatModel } from "../models/registry";
import { services } from "../services";
import { readContext } from "./context";
import { buildInstructions } from "./instructions";
import { buildTools, describeToolsets } from "./toolsets";

export const ALFRED_AGENT_ID = "alfred";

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
      return buildInstructions(ctx, { facts, toolsets });
    },
    model: ({ requestContext }) => createChatModel(readContext(requestContext).modelId),
    tools: async ({ requestContext }) => buildTools(readContext(requestContext)),
  });
}
