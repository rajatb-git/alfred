import type { ModelInfo, ToolsetId } from "@alfred/shared";
import { RequestContext } from "@mastra/core/request-context";

/** Everything Alfred needs to know about the current request. */
export type AlfredContext = {
  threadId: string;
  modelId: string;
  model?: ModelInfo;
  think: boolean;
  toolsets: ToolsetId[];
  timezone: string;
  now: Date;
};

const KEY = "alfred";

export function makeRequestContext(ctx: AlfredContext): RequestContext {
  const requestContext = new RequestContext();
  requestContext.set(KEY, ctx);
  return requestContext;
}

export function readContext(requestContext: RequestContext | undefined): AlfredContext {
  const ctx = requestContext?.get(KEY) as AlfredContext | undefined;
  if (!ctx) throw new Error("Alfred request context is missing");
  return ctx;
}

/** A valid IANA time zone, or UTC. */
export function safeTimezone(timezone: string | undefined): string {
  if (!timezone) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return timezone;
  } catch {
    return "UTC";
  }
}
