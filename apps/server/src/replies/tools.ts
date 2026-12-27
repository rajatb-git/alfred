import { type RepliesResult, TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { readContext } from "../agent/context";
import { registerToolset } from "../agent/toolsets";
import { freshen, watchState } from "../google/gmail/watch";
import { services } from "../services";
import { SETTING } from "../settings/store";
import { dismissReply, listWaiting, lookForReplies } from "./check";

export const repliesListTool = createTool({
  id: TOOL.repliesList,
  description:
    "Which emails still need an answer: who asked the owner something they haven't answered, and who hasn't got back to them.",
  inputSchema: z.object({}),
  execute: async (_input, { requestContext }): Promise<RepliesResult> => {
    const { db } = services();
    const note = await freshen(db, SETTING.replies, lookForReplies);
    const waiting = await listWaiting(db, readContext(requestContext).timezone);
    return { waiting, ...(note ? { note } : {}) };
  },
});

export const repliesDismissTool = createTool({
  id: TOOL.repliesDismiss,
  description:
    "Take a conversation off the list when the owner says it needs no answer. The email stays as it is.",
  inputSchema: z.object({ id: z.string().describe("Its id, from replies_list") }),
  execute: async ({ id }): Promise<RepliesResult> =>
    (await dismissReply(services().db, id))
      ? { note: "It's off the list, until a new email comes in it." }
      : { error: "There's no such conversation. Look at replies_list for its id." },
});

registerToolset({
  id: "replies",
  summary:
    "who's waiting for an answer: emails the owner hasn't replied to, and people who never got back to them",
  describe: () =>
    "replies_*: read from the last three weeks of the owner's email. In replies_list, says has who, when and what in words: use it. on is me when the owner owes the answer, and them when the other one does. To draft an answer, get the gmail tools, read the conversation with gmail_read_thread, then call gmail_reply with its threadId and account: the owner sees it and approves before it's sent. From iCloud nothing can be sent, so there write the answer in the chat for them to copy. Never make up what the owner would say yes or no to: ask.",
  tools: async () =>
    (await watchState(services().db, SETTING.replies)).enabled
      ? { [TOOL.repliesList]: repliesListTool, [TOOL.repliesDismiss]: repliesDismissTool }
      : {},
});
