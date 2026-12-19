import type { BuiltinToolsetId } from "@alfred/shared";
import type { AlfredContext } from "./context";

// biome-ignore lint/suspicious/noExplicitAny: tools carry their own schemas
export type ToolMap = Record<string, any>;

export type ToolsetProvider = {
  id: BuiltinToolsetId | "mcp";
  /** One line for Alfred's instructions describing what this toolset is for. */
  describe?: (ctx: AlfredContext) => Promise<string | null> | string | null;
  /** Tools for this request; may be empty, for example when no account is connected. */
  tools: (ctx: AlfredContext) => Promise<ToolMap> | ToolMap;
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
  return ctx.toolsets.includes(provider.id);
}

/** Models that can't call tools get none (Ollama rejects tool definitions for them). */
export async function buildTools(ctx: AlfredContext): Promise<ToolMap> {
  if (ctx.model && !ctx.model.capabilities.tools) return {};
  const merged: ToolMap = {};
  for (const provider of providers) {
    if (!enabled(provider, ctx)) continue;
    Object.assign(merged, await provider.tools(ctx));
  }
  return merged;
}

export async function describeToolsets(ctx: AlfredContext): Promise<string[]> {
  if (ctx.model && !ctx.model.capabilities.tools) return [];
  const lines: string[] = [];
  for (const provider of providers) {
    if (!enabled(provider, ctx) || !provider.describe) continue;
    const line = await provider.describe(ctx);
    if (line) lines.push(line);
  }
  return lines;
}
