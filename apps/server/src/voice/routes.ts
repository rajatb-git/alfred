import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  BUILTIN_TOOLSETS,
  type PhoneAction,
  type PhoneNotification,
  type PhoneResult,
  type ProxmoxAction,
  phoneNotificationSchema,
  phoneScreenSchema,
  saidYes,
  TOOL,
  type ToolsetId,
} from "@alfred/shared";
import type { UIMessage } from "ai";
import { Hono } from "hono";
import { z } from "zod";
import type { ProtectedRoutes } from "../app";
import { CLAIMS, startReply } from "../chat/route";
import { recipientsOf } from "../google/gmail/tools";
import { newId } from "../lib/ids";
import { listServers } from "../mcp/store";
import { messageFrom, numberOf } from "../phone/tools";
import { getProxmox } from "../proxmox/connection";
import { previewPower } from "../proxmox/tools";
import { pushText } from "../schedules/run";
import type { Services } from "../services";
import { deleteSetting, getSetting, SETTING, setSetting } from "../settings/store";
import { createThread, getThread, listMessages, upsertMessage } from "../threads/store";

/**
 * Alfred as Home Assistant's voice assistant. Home Assistant's Alfred integration sends what was
 * said to /api/voice/turn with the voice key, and speaks the answer. Each Home Assistant
 * conversation is one Alfred chat. An action that needs the owner's OK is asked out loud, and
 * the next thing they say answers it. The Android app (android/) talks to the same route with a
 * key of its own, and is also told what to do on the phone.
 */

type VoiceKey = { hash: string; createdAt: string; usedAt?: string };

const hashOf = (key: string) => createHash("sha256").update(key).digest();

async function keyMatches(
  s: Services,
  header: string | undefined,
  setting: string,
): Promise<boolean> {
  const stored = await getSetting<VoiceKey>(s.db, setting);
  const given = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!stored || !given) return false;
  if (!timingSafeEqual(hashOf(given), Buffer.from(stored.hash, "hex"))) return false;
  // Settings says it's connected once the key has been used, not when it's made.
  if (!stored.usedAt)
    await setSetting(s.db, setting, { ...stored, usedAt: new Date().toISOString() });
  return true;
}

/** The most he says at once. On the phone he may be reading out messages. */
const SPOKEN_LENGTH = 600;
const PHONE_LENGTH = 2500;

const turnBody = z.object({
  text: z.string().trim().min(1).max(4000),
  // Home Assistant's conversation id: one chat per conversation.
  conversationId: z.string().regex(/^[\w-]{1,80}$/),
  timezone: z.string().max(80).optional(),
  // From the phone: its notifications, and what he read out by himself, which this answers.
  notifications: z.array(phoneNotificationSchema).max(20).optional(),
  readOut: z.string().max(4000).optional(),
  screen: phoneScreenSchema.optional(),
  canSeeScreen: z.boolean().optional(),
});

type ToolPart = {
  type: string;
  toolCallId?: string;
  output?: PhoneResult;
  state?: string;
  input?: {
    domain?: string;
    service?: string;
    entity_id?: string | string[];
    guest?: string | number;
    action?: ProxmoxAction;
    trip?: string;
    to?: string | string[];
    cc?: string | string[];
    bcc?: string | string[];
    text?: string;
    isSms?: boolean;
  };
  approval?: { id: string; approved?: boolean; reason?: string };
};

const waitingParts = (message: UIMessage | undefined) =>
  message?.role === "assistant"
    ? (message.parts as ToolPart[]).filter((part) => part.state === "approval-requested")
    : [];

/** What an action waiting for an OK would do, in a few spoken words. */
export function describeAction(part: ToolPart): string {
  const { domain, service, entity_id, guest, action, trip } = part.input ?? {};
  if (domain && service) {
    const things = [entity_id ?? []].flat().map((id) => id.split(".").at(-1) ?? id);
    const what = things.length ? ` the ${things.join(" and the ")}` : "";
    return `${service}${what}`.replace(/_/g, " ");
  }
  if (guest && action) return `${action === "shutdown" ? "shut down" : action} ${guest}`;
  if (part.type === `tool-${TOOL.tripsRemove}`) return `remove your trip to ${trip}`;
  const sends = [TOOL.gmailSend, TOOL.phoneText].map((tool) => `tool-${tool}`);
  if (sends.includes(part.type)) return "send it";
  return `go ahead with ${part.type.replace(/^tool-/, "").replace(/_/g, " ")}`;
}

/** The reply as Home Assistant should speak it, and whether to listen again for an answer. */
function spokenReply(
  message: UIMessage | undefined,
  length: number,
): {
  speech: string;
  continueConversation: boolean;
} {
  const waiting = waitingParts(message);
  const text = pushText(
    message && { ...message, parts: message.parts.filter((part) => part.type === "text") },
    length,
  );
  if (waiting.length > 0) {
    const question = text.endsWith("?")
      ? text
      : `${text ? `${text} ` : ""}Should I ${waiting.map(describeAction).join(", and ")}?`;
    return { speech: question, continueConversation: true };
  }
  if (!text) {
    return {
      speech: "Sorry, I didn't get an answer. Check that Ollama is running.",
      continueConversation: false,
    };
  }
  return { speech: text, continueConversation: text.endsWith("?") };
}

/** Said before the question: who an email or a text goes to, or that Alfred would switch itself off. */
async function beforeAsking(
  s: Services,
  message: UIMessage | undefined,
  notifications?: PhoneNotification[],
): Promise<string> {
  for (const { type, input } of waitingParts(message)) {
    if (type !== `tool-${TOOL.gmailSend}` || !input?.to) continue;
    const who = await recipientsOf({ to: input.to, cc: input.cc, bcc: input.bcc });
    if ("problem" in who) continue;
    const people = [...who.to, ...who.cc, ...who.bcc].join(" and ").replace(/["<>]/g, "");
    return `This email goes to ${people}. `;
  }
  for (const { type, input } of waitingParts(message)) {
    if (type !== `tool-${TOOL.phoneText}` || typeof input?.to !== "string") continue;
    const answered = !input.isSms && messageFrom(notifications, input.to);
    if (answered) return `Your answer to ${answered.from} on ${answered.app}: ${input.text}. `;
    const who = await numberOf(input.to);
    if (!("problem" in who)) return `Your text to ${who.name}: ${input.text}. `;
  }
  const proxmox = await getProxmox(s.db);
  if (!proxmox) return "";
  for (const { type, input } of waitingParts(message)) {
    if (type !== `tool-${TOOL.proxmoxPower}` || !input?.guest || !input.action) continue;
    const preview = await previewPower(proxmox, input.guest, input.action).catch(() => null);
    if (preview?.warning) return `${preview.warning} `;
  }
  return "";
}

/** What Home Assistant and the phone app call. They sign in with a key of their own, not a session. */
export function voiceRoutes(s: Services): Hono<{ Variables: { onPhone: boolean } }> {
  const app = new Hono<{ Variables: { onPhone: boolean } }>();

  app.use("*", async (c, next) => {
    const header = c.req.header("authorization");
    c.set("onPhone", await keyMatches(s, header, SETTING.phoneKey));
    if (c.get("onPhone") || (await keyMatches(s, header, SETTING.voiceKey))) return next();
    return c.json(
      { error: "That voice key isn't right. Make a new one in Alfred's Settings." },
      401,
    );
  });

  // For Home Assistant to check the address and key when the integration is set up.
  app.get("/check", (c) => c.body(null, 204));

  app.post("/turn", async (c) => {
    const parsed = turnBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid voice request" }, 400);
    const { text, conversationId, timezone, notifications, readOut, screen, canSeeScreen } =
      parsed.data;
    const chatId = `voice-${conversationId}`;
    if (!(await getThread(s.db, chatId))) {
      const title = text.length > 50 ? `${text.slice(0, 49).trimEnd()}…` : text;
      // Short requests all day would bury the chats in the list, so these have a fold of their own.
      await createThread(s.db, { id: chatId, title: `Voice: ${title}`, status: "archived" });
    }
    const lastBefore = (await listMessages(s.db, chatId)).at(-1);
    if (readOut) {
      await upsertMessage(s.db, chatId, {
        id: newId("msg"),
        parent_id: lastBefore?.id ?? null,
        format: "ai-sdk/v6",
        content: { role: "assistant", parts: [{ type: "text", text: readOut }] },
      });
    }
    const messages: UIMessage[] = (await listMessages(s.db, chatId)).map((row) => ({
      id: row.id,
      ...(row.content as Omit<UIMessage, "id">),
    }));

    let send: UIMessage[];
    const last = messages.at(-1);
    // What the phone was told to do already.
    const done = new Set(
      (last?.parts as ToolPart[] | undefined)
        ?.filter((part) => part.output)
        .map((part) => part.toolCallId),
    );
    if (waitingParts(last).length > 0 && last) {
      // The owner is answering Alfred's question: yes approves, anything else declines.
      const approved = saidYes(text);
      const parts = (last.parts as ToolPart[]).map((part) =>
        part.state === "approval-requested" && part.approval
          ? {
              ...part,
              state: "approval-responded",
              approval: {
                ...part.approval,
                approved,
                reason: approved ? undefined : `They said "${text}".`,
              },
            }
          : part,
      );
      send = [...messages.slice(0, -1), { ...last, parts: parts as UIMessage["parts"] }];
    } else {
      const question: UIMessage = {
        id: newId("msg"),
        role: "user",
        parts: [{ type: "text", text }],
      };
      const { id, ...content } = question;
      await upsertMessage(s.db, chatId, {
        id,
        parent_id: last?.id ?? null,
        format: "ai-sdk/v6",
        content,
      });
      send = [...messages, question];
    }

    const servers = (await listServers(s.db)).filter((server) => server.enabled);
    const toolsets: ToolsetId[] = [
      ...BUILTIN_TOOLSETS,
      ...servers.map((server) => `mcp:${server.id}` as const),
    ];
    const reply = await startReply(
      s,
      {
        id: chatId,
        messages: send,
        trigger: "submit-message",
        toolsets,
        think: false,
        timezone: timezone ?? "UTC",
      },
      { voice: true, onPhone: c.get("onPhone"), notifications, screen, canSeeScreen },
    );
    if ("error" in reply) return c.json({ speech: reply.error, continueConversation: false });
    // Home Assistant waits for the whole answer; it's saved from the other half of the stream.
    void reply.stream.cancel();
    const message = await reply.saved;
    const { speech, continueConversation } = spokenReply(
      message,
      c.get("onPhone") ? PHONE_LENGTH : SPOKEN_LENGTH,
    );
    const before = await beforeAsking(s, message, notifications);
    const answer = { speech: before + speech, continueConversation };
    if (!c.get("onPhone")) return c.json(answer);
    // Small models say it's done with nothing done, even when they're told so.
    const didNothing = !message?.parts.some((part) => part.type.startsWith("tool-"));
    if (didNothing && CLAIMS.test(speech) && !speech.includes("?")) {
      answer.speech = "I'm sorry, that didn't work, and nothing was done. Ask me again.";
    }
    // A small model can call the same tool twice, and nobody should be rung twice.
    const actions = new Map<string, PhoneAction>();
    for (const part of (message?.parts ?? []) as ToolPart[]) {
      const { action } = part.output ?? {};
      if (!part.type.startsWith("tool-phone_") || done.has(part.toolCallId) || !action) continue;
      actions.set(JSON.stringify(action), action);
    }
    return c.json({
      ...answer,
      // The phone has to be unlocked before a yes counts.
      needsOk: waitingParts(message).length > 0,
      actions: [...actions.values()],
    });
  });

  return app;
}

const askingBody = z.object({
  parts: z
    .array(z.object({ toolName: z.string(), args: z.any() }))
    .min(1)
    .max(20),
});

/** Making and removing the keys, from Settings. A key is shown once and kept hashed. */
export const voiceKeyRoutes: ProtectedRoutes = (app, s) => {
  // Talking hands-free in the app: what to ask out loud before an action that needs an OK.
  app.post("/api/talk/question", async (c) => {
    const parsed = askingBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "There's nothing to ask about." }, 400);
    const parts = parsed.data.parts.map(({ toolName, args }) => ({
      type: `tool-${toolName}`,
      state: "approval-requested",
      input: args,
    })) as ToolPart[];
    const message = { id: "asking", role: "assistant", parts } as unknown as UIMessage;
    const question = `Should I ${parts.map(describeAction).join(", and ")}?`;
    return c.json({ speech: (await beforeAsking(s, message)) + question });
  });

  // One key for Home Assistant and one for the phone, so either can be taken away.
  for (const [path, setting] of [
    ["/api/voice-key", SETTING.voiceKey],
    ["/api/phone-key", SETTING.phoneKey],
  ] as const) {
    app.get(path, async (c) => {
      const stored = await getSetting<VoiceKey>(s.db, setting);
      return c.json({ createdAt: stored?.createdAt ?? null, usedAt: stored?.usedAt ?? null });
    });

    app.post(path, async (c) => {
      const key = `alfred_${randomBytes(32).toString("base64url")}`;
      const createdAt = new Date().toISOString();
      await setSetting(s.db, setting, { hash: hashOf(key).toString("hex"), createdAt });
      return c.json({ key, createdAt });
    });

    app.delete(path, async (c) => {
      await deleteSetting(s.db, setting);
      return c.body(null, 204);
    });
  }
};
