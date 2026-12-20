import { BUILTIN_TOOLSETS, type ScheduleRecord, type ToolsetId } from "@alfred/shared";
import type { UIMessage } from "ai";
import { startReply } from "../chat/route";
import { newId } from "../lib/ids";
import { listServers } from "../mcp/store";
import { sendPush } from "../push/push";
import type { Services } from "../services";
import { createThread, upsertMessage } from "../threads/store";
import { dueSchedules, markFailed, markStarted } from "./store";

const CHECK_EVERY_MS = 30_000;
const PUSH_LENGTH = 240;

/** The reply as a short line for a notification: markdown marks and extra space taken out. */
export function pushText(message: UIMessage | undefined): string {
  const parts = message?.parts ?? [];
  if (parts.some((part) => "state" in part && part.state === "approval-requested")) {
    return "Alfred is waiting for your OK.";
  }
  const text = parts
    .map((part) => (part.type === "text" ? part.text : ""))
    .join(" ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#*_>`|]/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > PUSH_LENGTH ? `${text.slice(0, PUSH_LENGTH - 1).trimEnd()}…` : text;
}

/**
 * Runs a scheduled prompt in a new chat, with every toolset that's on, and sends the answer as a
 * notification that opens the chat. Resolves with the chat's id once the reply has started;
 * `done` settles when it's sent.
 */
export async function runSchedule(
  s: Services,
  schedule: ScheduleRecord,
): Promise<{ chatId: string; done: Promise<void> }> {
  const chatId = newId("thr");
  const day = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: schedule.timezone,
  });
  await createThread(s.db, { id: chatId, title: `${schedule.name}, ${day}` });
  const question: UIMessage = {
    id: newId("msg"),
    role: "user",
    parts: [{ type: "text", text: schedule.prompt }],
  };
  const { id, ...content } = question;
  await upsertMessage(s.db, chatId, { id, parent_id: null, format: "ai-sdk/v6", content });
  await markStarted(s.db, schedule, chatId);

  const servers = (await listServers(s.db)).filter((server) => server.enabled);
  const toolsets: ToolsetId[] = [
    ...BUILTIN_TOOLSETS,
    ...servers.map((server) => `mcp:${server.id}` as const),
  ];
  const fail = async (error: string) => {
    await markFailed(s.db, schedule.id, error);
    await sendPush(s.db, {
      title: schedule.name,
      body: `It didn't run: ${error}`,
      url: `/chat/${chatId}`,
    });
  };

  const reply = await startReply(s, {
    id: chatId,
    messages: [question],
    trigger: "submit-message",
    toolsets,
    think: false,
    timezone: schedule.timezone,
  });
  if ("error" in reply) return { chatId, done: fail(reply.error) };
  // Nobody is watching this one; the reply is saved from the other half of the stream.
  void reply.stream.cancel();
  const done = reply.saved.then(async (message) => {
    const body = pushText(message);
    if (!body) return fail("Alfred didn't write an answer. Check that Ollama is running.");
    await sendPush(s.db, {
      title: schedule.name,
      body,
      url: `/chat/${chatId}`,
      tag: `schedule-${schedule.id}`,
    });
  });
  return { chatId, done };
}

let timer: ReturnType<typeof setInterval> | undefined;
let checking = false;

/** Runs the schedules that are due, one at a time, then checks again every half minute. */
export function startScheduler(s: Services): void {
  const check = async () => {
    if (checking) return;
    checking = true;
    try {
      for (const schedule of await dueSchedules(s.db, new Date())) {
        const { done } = await runSchedule(s, schedule);
        await done;
      }
    } catch (error) {
      console.error("[alfred] a scheduled prompt failed:", error);
    } finally {
      checking = false;
    }
  };
  clearInterval(timer);
  timer = setInterval(() => void check(), CHECK_EVERY_MS);
  void check();
}
