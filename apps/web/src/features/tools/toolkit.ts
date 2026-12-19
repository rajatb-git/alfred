import { TOOL } from "@alfred/shared";
import type { Toolkit } from "@assistant-ui/react";
import { ReadPageCard } from "./web/ReadPageCard";
import { ResearchCard } from "./web/ResearchCard";
import { WebSearchCard } from "./web/WebSearchCard";

/**
 * How Alfred's server-side tools look in the thread. The tools themselves run on the server; these
 * entries only carry their renderers. Standalone cards sit in the message, outside the folded
 * "tool calls" group.
 */
export const alfredToolkit: Toolkit = {
  [TOOL.webSearch]: { type: "backend", display: "standalone", render: WebSearchCard },
  [TOOL.readPage]: { type: "backend", display: "standalone", render: ReadPageCard },
  [TOOL.deepResearch]: { type: "backend", display: "standalone", render: ResearchCard },
};
