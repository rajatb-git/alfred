import type {
  KeepChangeResult,
  KeepNotesResult,
  TaskChangeResult,
  TasksResult,
} from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { makeRequestContext } from "../agent/context";
import { FAKE_IDENTITIES, installFakeGoogle } from "../testing/fake-google-world";
import { createHarness } from "../testing/harness";
import { clearAccessTokens } from "./client";
import { setConsentOverride } from "./consent-override";
import { setGoogleFetch } from "./http";
import { keepCreateNoteTool, keepDeleteNoteTool, keepListNotesTool } from "./keep/tools";
import { googleRoutes } from "./routes";
import { tasksAddTool, tasksDeleteTool, tasksListTool, tasksUpdateTool } from "./tasks/tools";

const [HOME, WORK] = FAKE_IDENTITIES.map((i) => i.email) as [string, string];

const ctx = makeRequestContext({
  threadId: "t",
  modelId: "fake",
  think: false,
  toolsets: ["tasks", "keep"],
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
async function connectedWorld(options: { keepForWork?: boolean } = {}) {
  const h = await createHarness({ routes: [googleRoutes] });
  installFakeGoogle(h.services.config);
  clearAccessTokens();
  for (const query of ["", options.keepForWork ? "?keep=1" : ""]) {
    const { url } = await (await h.request(`/api/google/connect${query}`)).json();
    await h.request(url);
  }
  return h;
}

/** Asks for Keep on an account that is already connected, as "Turn on Keep" does. */
async function turnOnKeep(h: Awaited<ReturnType<typeof connectedWorld>>, email: string) {
  const query = new URLSearchParams({ account: email, keep: "1" });
  const { url } = await (await h.request(`/api/google/connect?${query}`)).json();
  await h.request(url);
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
});

describe("Google Keep", () => {
  it("is off until the owner turns it on for an account", async () => {
    await connectedWorld();
    const result = await run<KeepNotesResult>(keepListNotesTool, {});
    expect(result.error).toContain("Keep isn't turned on");
  });

  it("lists, searches, makes and deletes notes in an account that has it", async () => {
    await connectedWorld({ keepForWork: true });
    const all = await run<KeepNotesResult>(keepListNotesTool, {});
    expect(all.notes.map((n) => n.title)).toEqual(["Offsite packing", "Pitch thoughts"]);
    expect(all.notes[0]?.items?.[0]).toEqual({ text: "Laptop charger", checked: true });

    const found = await run<KeepNotesResult>(keepListNotesTool, { search: "harbour deck" });
    expect(found.notes.map((n) => n.title)).toEqual(["Pitch thoughts"]);

    const made = await run<KeepChangeResult>(keepCreateNoteTool, {
      title: "Shopping",
      items: ["Oat milk", "Coffee"],
    });
    expect(made.account).toBe(WORK);
    expect(made.note?.items).toEqual([
      { text: "Oat milk", checked: false },
      { text: "Coffee", checked: false },
    ]);

    const gone = await run<KeepChangeResult>(keepDeleteNoteTool, { noteId: made.note?.id });
    expect(gone).toEqual({ account: WORK, deleted: true });
  });

  it("says plainly when Google refuses Keep for an account", async () => {
    const h = await connectedWorld({ keepForWork: true });
    await turnOnKeep(h, HOME);
    const both = await run<KeepNotesResult>(keepListNotesTool, {});
    expect(both.notes.length).toBe(2);
    expect(both.errors?.[0]?.account).toBe(HOME);
    expect(both.errors?.[0]?.error).toContain("Workspace accounts");

    const refused = await run<KeepChangeResult>(keepCreateNoteTool, {
      title: "Gift ideas",
      text: "A scarf",
      account: HOME,
    });
    expect(refused.error).toContain(`Google wouldn't open Keep for ${HOME}`);
  });
});
