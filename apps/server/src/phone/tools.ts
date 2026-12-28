import { type NavigateResult, TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { registerToolset } from "../agent/toolsets";
import { destinationOf } from "../places/tools";

/** The phone reads `action` from the answer and does it once Alfred has spoken. */
export const phoneNavigateTool = createTool({
  id: TOOL.phoneNavigate,
  description:
    "Start directions in Google Maps on the owner's phone, from where they are. For navigate to, take me to, directions to.",
  inputSchema: z.object({
    to: z.string().min(2).max(200).describe("Such as home, work, a place's name or an address"),
    by: z.enum(["car", "foot", "bike"]).default("car"),
  }),
  execute: async ({ to, by = "car" }): Promise<NavigateResult> => {
    const target = await destinationOf(to);
    if ("problem" in target) return { error: target.problem };
    const { name, address, point } = target;
    return {
      action: {
        do: "navigate",
        to: point ? `${point.latitude},${point.longitude}` : (address ?? name),
        by,
      },
      name,
      note: "The directions start as soon as you've answered. Say so in a few words, with where to.",
    };
  },
});

registerToolset({
  id: "phone",
  always: true,
  describe: (ctx) =>
    ctx.onPhone
      ? "phone_navigate: you're on the owner's phone, and this starts directions there. Use it when they want to go somewhere now; places_drive only tells how long it takes."
      : null,
  tools: (ctx) => (ctx.onPhone ? { [TOOL.phoneNavigate]: phoneNavigateTool } : {}),
});
