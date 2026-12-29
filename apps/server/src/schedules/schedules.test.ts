import { type ScheduleInput, type ScheduleRecord, TOOL } from "@alfred/shared";
import type { UIMessage } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAlfredAgent } from "../agent/alfred";
import { run } from "../db/client";
import { setModelOverride } from "../models/registry";
import { addSubscription, type PushMessage, setPushSend } from "../push/push";
import { createHarness, json } from "../testing/harness";
import {
  FAKE_MODEL_INFO,
  lastIsToolResult,
  lastUserText,
  scriptedModel,
  systemText,
} from "../testing/mock-model";
import { getThread, listMessages } from "../threads/store";
import { scheduleRoutes } from "./routes";
import { pushText, tellOfCutOff } from "./run";
import { dueSchedules, nextRunAfter } from "./store";

const morning: ScheduleInput = {
  name: "Morning brief",
  prompt: "What's on today?",
  repeat: "weekdays",
  time: "07:30",
  weekday: 1,
  timezone: "America/Chicago",
  enabled: true,
  onlyWhenNeeded: false,
};

// Sunday 20 December 2026, noon UTC.
const sunday = new Date("2026-12-20T12:00:00Z");

async function setup() {
  const harness = await createHarness({
    agents: { alfred: createAlfredAgent() },
    routes: [scheduleRoutes],
  });
  const pushes: PushMessage[] = [];
  setPushSend((async (_sub: unknown, payload: string) => {
    pushes.push(JSON.parse(payload));
    return { statusCode: 201, body: "", headers: {} };
  }) as never);
  await addSubscription(
    harness.services.db,
    { endpoint: "https://push.example.com/1", keys: { p256dh: "k", auth: "a" } },
    "phone",
  );
  return { ...harness, pushes };
}

afterEach(() => {
  setPushSend(null);
  setModelOverride(null);
});

describe("when a schedule runs", () => {
  it("runs on weekdays, one weekday, or each hour, in its own time zone", () => {
    expect(nextRunAfter(morning, sunday)?.toISOString()).toBe("2026-12-21T13:30:00.000Z");
    expect(nextRunAfter({ ...morning, repeat: "day" }, sunday)?.toISOString()).toBe(
      "2026-12-20T13:30:00.000Z",
    );
    expect(nextRunAfter({ ...morning, repeat: "week", weekday: 5 }, sunday)?.toISOString()).toBe(
      "2026-12-25T13:30:00.000Z",
    );
    expect(nextRunAfter({ ...morning, repeat: "hour" }, sunday)?.toISOString()).toBe(
      "2026-12-20T12:30:00.000Z",
    );
  });
});

describe("/api/schedules", () => {
  it("adds, changes and removes a schedule", async () => {
    const { request } = await setup();
    const created = await request("/api/schedules", json(morning));
    expect(created.status).toBe(201);
    const schedule = (await created.json()) as ScheduleRecord;
    expect(schedule.nextRunAt).not.toBeNull();

    const paused = await request(
      `/api/schedules/${schedule.id}`,
      json({ ...morning, enabled: false }, "PUT"),
    );
    expect(((await paused.json()) as ScheduleRecord).nextRunAt).toBeNull();

    const bad = await request("/api/schedules", json({ ...morning, time: "7.30" }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "Use a time such as 07:30." });

    expect((await request(`/api/schedules/${schedule.id}`, { method: "DELETE" })).status).toBe(204);
    expect(await (await request("/api/schedules")).json()).toEqual([]);
  });

  it("runs the prompt in a new chat and sends the answer to the phone", async () => {
    setModelOverride(
      scriptedModel((prompt) => ({ text: `**Today:** ${lastUserText(prompt)} Nothing much.` })),
      [FAKE_MODEL_INFO],
    );
    const { request, services, pushes } = await setup();
    const schedule = (await (
      await request("/api/schedules", json(morning))
    ).json()) as ScheduleRecord;

    const ran = await request(`/api/schedules/${schedule.id}/run`, { method: "POST" });
    const { chatId } = (await ran.json()) as { chatId: string };
    await vi.waitFor(() => expect(pushes).toHaveLength(1), { timeout: 10_000 });

    expect(pushes[0]).toEqual({
      title: "Morning brief",
      body: "Today: What's on today? Nothing much.",
      url: `/chat/${chatId}`,
      tag: `schedule-${schedule.id}`,
    });
    expect((await getThread(services.db, chatId))?.title).toMatch(/^Morning brief, \w+day, /);
    const messages = await listMessages(services.db, chatId);
    expect(messages.map((m) => (m.content as UIMessage).role)).toEqual(["user", "assistant"]);
    const [after] = (await (await request("/api/schedules")).json()) as ScheduleRecord[];
    expect(after?.lastChatId).toBe(chatId);
    expect(after?.lastError).toBeNull();
  });

  it("doesn't pass half an answer off as one, nor lose a run that a restart cut off", async () => {
    setModelOverride(
      scriptedModel((prompt) => {
        if (lastIsToolResult(prompt)) throw new Error("terminated");
        return {
          text: "You have three things today, and the first",
          toolCalls: [{ toolName: TOOL.webSearch, input: { query: "x" } }],
        };
      }),
      [FAKE_MODEL_INFO],
    );
    const { request, services, pushes } = await setup();
    const schedule = (await (
      await request("/api/schedules", json(morning))
    ).json()) as ScheduleRecord;
    await request(`/api/schedules/${schedule.id}/run`, { method: "POST" });
    await vi.waitFor(() => expect(pushes).toHaveLength(1), { timeout: 10_000 });
    expect(pushes[0]?.body).toMatch(/^It didn't run: The answer got cut off part way\./);

    // As a restart leaves it: started, and no word of how it ended.
    await run(services.db, "UPDATE schedules SET last_error = NULL");
    await tellOfCutOff(services);
    await tellOfCutOff(services);
    expect(pushes).toHaveLength(2);
    expect(pushes[1]?.body).toMatch(/Alfred restarted before the answer was done/);
  });

  it("stays quiet when the answer needs nothing, and sends a shorter one when it does", async () => {
    let answer = "Nothing new today.";
    let decision = '{"action": "drop", "reason": "Nothing needs them."}';
    setModelOverride(
      scriptedModel((prompt) =>
        systemText(prompt).includes("You sort notifications")
          ? { text: decision }
          : { text: answer },
      ),
      [FAKE_MODEL_INFO],
    );
    const { request, pushes } = await setup();
    const schedule = (await (
      await request("/api/schedules", json({ ...morning, onlyWhenNeeded: true }))
    ).json()) as ScheduleRecord;
    const runIt = () => request(`/api/schedules/${schedule.id}/run`, { method: "POST" });
    const latest = async () =>
      ((await (await request("/api/schedules")).json()) as ScheduleRecord[])[0];

    await runIt();
    await vi.waitFor(async () => expect((await latest())?.lastQuiet).toBe(true), {
      timeout: 10_000,
    });
    expect(pushes).toHaveLength(0);

    answer = "Your 9:00 with the dentist moved to 8:30.";
    decision =
      '{"action": "rewrite", "title": "Dentist moved", "message": "Now 8:30.", "reason": "A change they need."}';
    await runIt();
    await vi.waitFor(() => expect(pushes).toHaveLength(1), { timeout: 10_000 });
    expect(pushes[0]).toMatchObject({ title: "Dentist moved", body: "Now 8:30." });
    expect((await latest())?.lastQuiet).toBe(false);
  });

  it("finds the schedules that are due, and not the paused ones", async () => {
    const { request, services } = await setup();
    const due = (await (await request("/api/schedules", json(morning))).json()) as ScheduleRecord;
    await request("/api/schedules", json({ ...morning, name: "Paused", enabled: false }));
    await run(services.db, "UPDATE schedules SET next_run_at = ? WHERE id = ?", [
      "2026-01-01T00:00:00.000Z",
      due.id,
    ]);
    expect((await dueSchedules(services.db, sunday)).map((s) => s.id)).toEqual([due.id]);
  });
});

describe("pushText", () => {
  it("says when Alfred is waiting for an OK", () => {
    const message = {
      id: "m",
      role: "assistant",
      parts: [{ type: "tool-gmail_send", state: "approval-requested" }],
    } as unknown as UIMessage;
    expect(pushText(message)).toBe("Alfred is waiting for your OK.");
  });

  it("drops code and links' addresses, and cuts a long answer", () => {
    const text = `See [the forecast](https://example.com).\n\n\`\`\`js\nx\n\`\`\`\n${"word ".repeat(80)}`;
    const body = pushText({ id: "m", role: "assistant", parts: [{ type: "text", text }] });
    expect(body.startsWith("See the forecast. word")).toBe(true);
    expect(body.length).toBe(240);
    expect(body.endsWith("…")).toBe(true);
  });
});
