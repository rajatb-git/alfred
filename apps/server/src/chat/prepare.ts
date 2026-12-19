import type { ModelInfo } from "@alfred/shared";
import type { UIMessage } from "ai";

export type MessagePreparer = (
  messages: UIMessage[],
  model: ModelInfo | undefined,
) => Promise<UIMessage[]> | UIMessage[];

const preparers: MessagePreparer[] = [];

/** Steps that rewrite the conversation before it reaches the model (attachments, trimming). */
export function registerPreparer(preparer: MessagePreparer): void {
  preparers.push(preparer);
}

export async function prepareMessages(
  messages: UIMessage[],
  model: ModelInfo | undefined,
): Promise<UIMessage[]> {
  let current = messages;
  for (const preparer of preparers) current = await preparer(current, model);
  return current;
}
