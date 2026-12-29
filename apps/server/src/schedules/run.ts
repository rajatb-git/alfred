import { BUILTIN_TOOLSETS, type ScheduleRecord, type ToolsetId } from "@alfred/shared";
import type { UIMessage } from "ai";
import { startReply } from "../chat/route";
import { newId } from "../lib/ids";
import { listServers } from "../mcp/store";
import { decide } from "../notifications/decide";
import { sendPush } from "../push/push";
import type { Services } from "../services";
import { createThread, upsertMessage } from "../threads/store";
import { dueSchedules, markFailed, markQuiet, markStarted } from "./store";

const CHECK_EVERY_MS = 30_000;
const PUSH_LENGTH = 240;
const WAITING = "Alfred is waiting for your OK.";

/** The reply as a short line for a notification: markdown marks and extra space taken out. */
export function pushText(message: UIMessage | undefined, length = PUSH_LENGTH): string {
  const parts = message?.parts ?? [];
  if (parts.some((part) => "state" in part && part.state === "approval-requested")) {
    return WAITING;
  }
  const text = parts
    .map((part) => (part.type === "text" ? part.text : ""))
    .join(" ")
    .replace(/```[\s\S]*?```/g, " ")
    // Only what's Markdown: "4821#", "*67" and "Blue_Fox" are codes.
    .replace(/^\s*(#{1,6}|>)\s+/gm, "")
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(?<![\w*])([*_])(?=\S)([^*_\n]+?)(?<=\S)\1(?![\w*])/g, "$2")
    .replace(/^\s*[*+-]\s+/gm, "")
    .replace(/[`|]/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;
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
  // With the time, so two runs on one day (hourly, or Run now) tell apart.
  const when = new Date().toLocaleString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: schedule.timezone,
  });
  await createThread(s.db, { id: chatId, title: `${schedule.name}, ${when}` });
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
    let title = schedule.name;
    let body = pushText(message);
    if (!body) return fail("Alfred didn't write an answer. Check that Ollama is running.");
    // A wait for the owner's OK always goes out.
    if (schedule.onlyWhenNeeded && body !== WAITING) {
      const decision = await decide(
        { title: schedule.name, message: pushText(message, 2000) },
        {
          id: schedule.id,
          name: schedule.name,
          topic: "",
          kind: "plain",
          homeAssistant: false,
          rules: `This is Alfred's answer to a prompt they set to run on a schedule: "${schedule.prompt}". They only want to hear about it when something needs them. Drop it when it says there's nothing new, nothing due or nothing to do. Send or rewrite it when it holds something they need to know or act on.`,
        },
        schedule.timezone,
      );
      if (decision.action === "drop") return markQuiet(s.db, schedule.id);
      if (decision.action === "rewrite") {
        title = decision.title?.trim() || title;
        body = decision.message?.trim() || body;
      }
    }
    await sendPush(s.db, { title, body, url: `/chat/${chatId}`, tag: `schedule-${schedule.id}` });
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
