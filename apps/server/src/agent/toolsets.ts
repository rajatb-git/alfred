import { type BuiltinToolsetId, TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { AlfredContext } from "./context";

// biome-ignore lint/suspicious/noExplicitAny: tools carry their own schemas
export type ToolMap = Record<string, any>;

/** Tools that are left out of the prompt until Alfred loads them with use_tools. */
type ToolGroup = {
  name: string;
  /** What it's for, in the short line Alfred picks it by. */
  summary: string;
  /** How to use the tools, given once they're loaded. */
  notes: string;
  tools: string[];
  words?: RegExp;
};

type ToolsetProvider = {
  id: BuiltinToolsetId | "mcp" | "phone";
  /** One line for Alfred's instructions describing what this toolset is for. */
  describe?: (ctx: AlfredContext) => Promise<string | null> | string | null;
  /** Tools for this request; may be empty, for example when no account is connected. */
  tools: (ctx: AlfredContext) => Promise<ToolMap> | ToolMap;
  /** Makes this a group Alfred loads when it needs it: what it's for, in one short line. */
  summary?: string;
  /**
   * Words that leave no doubt what a message is about. Then the group is there from the start: a
   * small model asked about its servers looked at the house instead, and said all was well.
   */
  words?: RegExp;
  /** Groups of its own, for MCP, where each server is one. */
  groups?: (ctx: AlfredContext) => Promise<ToolGroup[]>;
  /** Always on, whatever the composer toggles say. */
  always?: boolean;
};

const providers: ToolsetProvider[] = [];

export function registerToolset(provider: ToolsetProvider): void {
  const existing = providers.findIndex((p) => p.id === provider.id);
  if (existing >= 0) providers.splice(existing, 1, provider);
  else providers.push(provider);
}

function enabled(provider: ToolsetProvider, ctx: AlfredContext): boolean {
  if (provider.always) return true;
  if (provider.id === "mcp") return ctx.toolsets.some((id) => id.startsWith("mcp:"));
  return ctx.toolsets.some((id) => id === provider.id);
}

/** Most of what's said to the voice assistant is about the house, so there it's always loaded. */
const onDemand = (provider: ToolsetProvider, ctx: AlfredContext) =>
  Boolean(provider.summary) && !(ctx.voice && provider.id === "home");

/** Every tool that's switched on. Which of them the model sees is decided at each step. */
export async function buildTools(ctx: AlfredContext): Promise<ToolMap> {
  // Models that can't call tools get none; Ollama rejects tool definitions for them.
  if (ctx.model && !ctx.model.capabilities.tools) return {};
  const merged: ToolMap = {};
  const loadable: ToolMap = {};
  for (const provider of providers) {
    if (!enabled(provider, ctx)) continue;
    const isLoadable = provider.groups || onDemand(provider, ctx);
    Object.assign(isLoadable ? loadable : merged, await provider.tools(ctx));
  }
  const groups = await toolGroups(ctx);
  if (groups.length > 0) merged[TOOL.useTools] = useToolsTool(groups);
  // These come last, so Ollama needn't read the others again once he has loaded some.
  return { ...merged, ...loadable };
}

/** Notes on the tools that are always there. A group's own notes come with use_tools. */
export async function describeToolsets(ctx: AlfredContext): Promise<string[]> {
  if (ctx.model && !ctx.model.capabilities.tools) return [];
  const lines: string[] = [];
  for (const provider of providers) {
    if (!enabled(provider, ctx) || onDemand(provider, ctx) || !provider.describe) continue;
    const line = await provider.describe(ctx);
    if (line) lines.push(line);
  }
  const groups = await toolGroups(ctx);
  if (groups.length > 0) {
    const names = groups.map((group) => group.name).join(", ");
    lines.push(
      `use_tools: gets you more tools, for ${names}. When a message is about one of these, call use_tools first, then the tool you need. Never say you can't see or do something it covers.`,
    );
  }
  return lines;
}

/** The groups Alfred can load in this chat: switched on, and connected. */
export async function toolGroups(ctx: AlfredContext): Promise<ToolGroup[]> {
  if (ctx.model && !ctx.model.capabilities.tools) return [];
  const groups: ToolGroup[] = [];
  for (const provider of providers) {
    if (!enabled(provider, ctx)) continue;
    if (provider.groups) groups.push(...(await provider.groups(ctx)));
    if (!onDemand(provider, ctx)) continue;
    const tools = Object.keys(await provider.tools(ctx));
    if (tools.length === 0) continue;
    const notes = (await provider.describe?.(ctx)) ?? "";
    const { id, summary = "", words } = provider;
    groups.push({ name: id, summary, notes, tools, words });
  }
  return groups;
}

/**
 * The tools to leave out for now: those of every group this chat hasn't used. A group counts as
 * loaded once use_tools has named it or one of its tools has been called, even too early.
 */
export function unloadedTools(
  groups: ToolGroup[],
  calls: { toolName: string; input: unknown }[],
): string[] {
  const used = new Set(calls.map((call) => call.toolName));
  const named = calls.flatMap((call) =>
    call.toolName === TOOL.useTools ? ((call.input as { groups?: string[] })?.groups ?? []) : [],
  );
  return groups
    .filter((group) => !named.includes(group.name) && !group.tools.some((tool) => used.has(tool)))
    .flatMap((group) => group.tools);
}

/** The list is in the tool itself, as small models look there more than in their instructions. */
const useToolsTool = (groups: ToolGroup[]) =>
  createTool({
    id: TOOL.useTools,
    description: [
      "Get the tools for one of these. Call this first when a message is about any of them:",
      ...groups.map((group) => `- ${group.name}: ${group.summary}`),
      "The tools are there on your next step, and stay for the rest of the chat.",
    ].join("\n"),
    inputSchema: z.object({ groups: z.array(z.enum(groups.map((group) => group.name))).min(1) }),
    execute: async (input) => ({
      notes: groups.filter((g) => input.groups.includes(g.name)).map((group) => group.notes),
    }),
  });
