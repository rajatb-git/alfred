import type { TaskChangeResult, TasksResult } from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { makeRequestContext } from "../agent/context";
import { FAKE_IDENTITIES, installFakeGoogle } from "../testing/fake-google-world";
import { createHarness } from "../testing/harness";
import { clearAccessTokens } from "./client";
import { setConsentOverride } from "./consent-override";
import { setGoogleFetch } from "./http";
import { googleRoutes } from "./routes";
import { tasksAddTool, tasksDeleteTool, tasksListTool, tasksUpdateTool } from "./tasks/tools";

const [HOME, WORK] = FAKE_IDENTITIES.map((i) => i.email) as [string, string];

const ctx = makeRequestContext({
  threadId: "t",
  modelId: "fake",
  think: false,
  toolsets: ["tasks"],
  timezone: "Europe/London",
  now: new Date(),
});
// biome-ignore lint/suspicious/noExplicitAny: tools are called directly, as Mastra would
const run = <T>(tool: { execute?: any }, input: unknown) =>
  tool.execute(input, { requestContext: ctx }) as Promise<T>;

afterEach(() => {
  setGoogleFetch(null);
  setConsentOverride(null);
});

/** Connects the home account, then the work account, the way Settings does. */
async function connectedWorld() {
  const h = await createHarness({ routes: [googleRoutes] });
  installFakeGoogle(h.services.config);
  clearAccessTokens();
  for (let i = 0; i < 2; i++) {
    const { url } = await (await h.request("/api/google/connect")).json();
    await h.request(url);
  }
  return h;
}

describe("Google Tasks", () => {
  it("lists open to-dos from every account, soonest first", async () => {
    await connectedWorld();
    const result = await run<TasksResult>(tasksListTool, {});
    expect(result.error).toBeUndefined();
    const titles = result.tasks.map((t) => t.title);
    expect(titles).toContain("Order new sketchbooks");
    expect(titles).not.toContain("Post the Christmas cards");
    // Due tomorrow, then in two days, then in nine; undated ones after.
    expect(titles.slice(0, 3)).toEqual([
      "Send the Q1 plan to Priya",
      "Book the boiler service",
      "Renew the car insurance",
    ]);
    expect(result.tasks[0]).toMatchObject({ account: WORK, listTitle: "My Tasks" });
    expect(result.tasks[0]?.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const withDone = await run<TasksResult>(tasksListTool, { account: HOME, includeDone: true });
    const done = withDone.tasks.find((t) => t.title === "Post the Christmas cards");
    expect(done?.done).toBe(true);
    expect(withDone.tasks.every((t) => t.account === HOME)).toBe(true);
  });

  it("adds a to-do to a named list, ticks it off and opens it again", async () => {
    await connectedWorld();
    const added = await run<TaskChangeResult>(tasksAddTool, {
      title: "Frame the harbour print",
      due: "2026-12-23",
      list: "studio",
      account: WORK,
    });
    expect(added.task).toMatchObject({
      title: "Frame the harbour print",
      due: "2026-12-23",
      listTitle: "Studio",
      done: false,
    });
    const ref = { taskId: added.task?.id, listId: added.task?.listId, account: WORK };

    const ticked = await run<TaskChangeResult>(tasksUpdateTool, { ...ref, done: true });
    expect(ticked.task?.done).toBe(true);
    const open = await run<TasksResult>(tasksListTool, { account: WORK });
    expect(open.tasks.map((t) => t.title)).not.toContain("Frame the harbour print");

    const reopened = await run<TaskChangeResult>(tasksUpdateTool, { ...ref, done: false });
    expect(reopened.task?.done).toBe(false);
  });

  it("deletes a to-do, and says when a list doesn't exist", async () => {
    await connectedWorld();
    const before = await run<TasksResult>(tasksListTool, { account: HOME });
    const target = before.tasks.find((t) => t.title === "Buy wrapping paper");
    const deleted = await run<TaskChangeResult>(tasksDeleteTool, {
      taskId: target?.id,
      listId: target?.listId,
      account: HOME,
    });
    expect(deleted).toEqual({ account: HOME, deleted: true });
    const after = await run<TasksResult>(tasksListTool, { account: HOME });
    expect(after.tasks.map((t) => t.title)).not.toContain("Buy wrapping paper");

    const wrong = await run<TaskChangeResult>(tasksAddTool, { title: "x", list: "Garden" });
    expect(wrong.error).toContain('no task list called "Garden"');
  });

  it("keeps one shopping list, wherever it is, and makes it when there's none", async () => {
    const h = await createHarness({ routes: [googleRoutes] });
    const { google } = installFakeGoogle(h.services.config);
    clearAccessTokens();
    const { url } = await (await h.request("/api/google/connect")).json();
    await h.request(url);
    const add = (title: string, list = "shopping list") =>
      run<TaskChangeResult>(tasksAddTool, { title, list });
    const eggs = await add("Eggs");
    expect(eggs.task).toMatchObject({ title: "Eggs", listTitle: "Shopping", account: HOME });
    expect((await add("Milk", "Groceries")).task?.listId).toBe(eggs.task?.listId);
    const made = () => google.calls.filter((c) => c.method === "POST" && /@me\/lists/.test(c.url));
    expect(made()).toHaveLength(1);

    // When Google can't say which lists there are, it doesn't make a second one.
    google.on("GET", /\/users\/@me\/lists$/, () =>
      google.json(500, { error: { message: "Try again" } }),
    );
    expect((await add("Bread")).error).toBeTruthy();
    expect(made()).toHaveLength(1);
  });
});
