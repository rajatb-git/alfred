import type { ModelInfo, PhoneNotification, PhoneScreen, ToolsetId } from "@alfred/shared";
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
  /** The reply is read aloud. */
  voice?: boolean;
  /** They're talking to the app on their phone, which can do things there. */
  onPhone?: boolean;
  /** What they just said to it. */
  said?: string;
  /** What he has said in this conversation, messages he read out by himself included. */
  heard?: string;
  /** What's among the phone's notifications. Undefined when the app isn't allowed to see them. */
  notifications?: PhoneNotification[];
  /** What was on the phone's screen. Never kept: only what's said about it is. */
  screen?: PhoneScreen;
  /** The owner lets the app look at the screen. */
  canSeeScreen?: boolean;
};

const KEY = "alfred";

export function makeRequestContext(ctx: AlfredContext): RequestContext {
  const requestContext = new RequestContext();
  requestContext.set(KEY, ctx);
  return requestContext;
}

/** Alfred's context from the plain copy of the request context an approval hook gets. */
export function contextInView(
  view: Record<string, unknown> | undefined,
): AlfredContext | undefined {
  return view?.[KEY] as AlfredContext | undefined;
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
