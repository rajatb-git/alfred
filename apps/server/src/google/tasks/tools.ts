import type { TaskChangeResult, TasksResult, TaskView } from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { registerToolset } from "../../agent/toolsets";
import { services } from "../../services";
import { describeAccounts, listAccounts } from "../accounts";
import {
  allGoogleClients,
  type GoogleClient,
  getGoogleClient,
  googleErrorMessage,
} from "../client";

export const TASKS = "https://tasks.googleapis.com/tasks/v1";

type GoogleTaskList = { id: string; title: string };
export type GoogleTask = {
  id: string;
  title?: string;
  notes?: string;
  due?: string;
  status?: "needsAction" | "completed";
  webViewLink?: string;
  deleted?: boolean;
};

const accountField = z
  .string()
  .optional()
  .describe("Account email or label; leave out for the default (or all, when listing)");
const dayField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-21")
  .describe("The day it's due, as 2026-12-21");

function taskView(task: GoogleTask, list: GoogleTaskList, account: string): TaskView {
  return {
    id: task.id,
    listId: list.id,
    listTitle: list.title,
    account,
    title: task.title || "(no title)",
    ...(task.notes ? { notes: task.notes } : {}),
    // Google keeps only the day, as midnight UTC.
    ...(task.due ? { due: task.due.slice(0, 10) } : {}),
    done: task.status === "completed",
    ...(task.webViewLink ? { link: task.webViewLink } : {}),
  };
}

async function listsOf(client: GoogleClient, signal?: AbortSignal): Promise<GoogleTaskList[]> {
  const result = await client.request<{ items?: GoogleTaskList[] }>(
    "GET",
    `${TASKS}/users/@me/lists`,
    { query: { maxResults: 100 }, signal },
  );
  return result.items ?? [];
}

/** The list with this name or id. "The shopping list" is the one called Shopping, or Groceries. */
function namedList(lists: GoogleTaskList[], listRef: string): GoogleTaskList | undefined {
  const plain = (name: string) =>
    name
      .toLowerCase()
      .replace(/\b(my|the|list)\b/g, "")
      .replace(/\b(grocery|groceries)\b/g, "shopping")
      .trim();
  return lists.find((l) => l.id === listRef || plain(l.title) === plain(listRef));
}

/** The list a name or id points at; with neither, the account's main list. */
async function findList(
  client: GoogleClient,
  listRef: string | undefined,
  signal?: AbortSignal,
): Promise<GoogleTaskList> {
  const lists = await listsOf(client, signal);
  const found = listRef?.trim() ? namedList(lists, listRef) : lists[0];
  if (!found) {
    throw new Error(
      listRef
        ? `There's no task list called "${listRef}" in ${client.account.email}.`
        : `${client.account.email} has no task lists.`,
    );
  }
  return found;
}

export const tasksListTool = createTool({
  id: TOOL.tasksList,
  description:
    "List the owner's to-dos from Google Tasks, across every connected account (or one). Shows open tasks unless includeDone is true.",
  inputSchema: z.object({
    account: accountField,
    list: z.string().optional().describe("A task list's name or id; leave out for every list"),
    includeDone: z.boolean().optional().describe("Also show finished tasks"),
  }),
  execute: async (input, { abortSignal }): Promise<TasksResult> => {
    try {
      const clients = input.account
        ? [await getGoogleClient(input.account)]
        : await allGoogleClients();
      if (!clients.length)
        return { tasks: [], lists: [], error: "No Google account is connected." };

      const result: TasksResult = { tasks: [], lists: [] };
      const errors: { account: string; error: string }[] = [];
      for (const client of clients) {
        const account = client.account.email;
        try {
          const lists = input.list
            ? [await findList(client, input.list, abortSignal)]
            : await listsOf(client, abortSignal);
          for (const list of lists) {
            result.lists.push({ account, id: list.id, title: list.title });
            const page = await client.request<{ items?: GoogleTask[] }>(
              "GET",
              `${TASKS}/lists/${encodeURIComponent(list.id)}/tasks`,
              {
                query: {
                  maxResults: 100,
                  showCompleted: Boolean(input.includeDone),
                  // Tasks ticked off in Google's own apps are "hidden"; showing done shows those too.
                  showHidden: Boolean(input.includeDone),
                },
                signal: abortSignal,
              },
            );
            for (const task of page.items ?? []) {
              if (!task.deleted) result.tasks.push(taskView(task, list, account));
            }
          }
        } catch (error) {
          errors.push({ account, error: googleErrorMessage(error) });
        }
      }

      // Open tasks first, then by the day they're due, with undated ones last.
      result.tasks.sort(
        (a, b) =>
          Number(a.done) - Number(b.done) ||
          (a.due ?? "9999-12-31").localeCompare(b.due ?? "9999-12-31"),
      );
      if (errors.length) result.errors = errors;
      return result;
    } catch (error) {
      return { tasks: [], lists: [], error: googleErrorMessage(error) };
    }
  },
});

export const tasksAddTool = createTool({
  id: TOOL.tasksAdd,
  description:
    "Add a to-do, or one thing to buy, to Google Tasks. It goes to the account's main list unless a list is named, such as Shopping.",
  inputSchema: z.object({
    title: z.string().min(1),
    notes: z.string().optional(),
    due: dayField.optional(),
    list: z.string().optional().describe("A task list's name or id"),
    account: accountField,
  }),
  execute: async (input, { abortSignal }): Promise<TaskChangeResult> => {
    try {
      let client = await getGoogleClient(input.account);
      let list: GoogleTaskList | undefined;
      if (input.list) {
        // The list may be in another account than the default one.
        const clients = input.account ? [client] : [client, ...(await allGoogleClients())];
        for (const one of clients) {
          list = namedList(await listsOf(one, abortSignal), input.list);
          if (list) client = one;
          if (list) break;
        }
        // Everyone means the same by a shopping list, so it's made; any other name may be a mistake.
        if (!list && /shopping|grocer/i.test(input.list)) {
          list = await client.request<GoogleTaskList>("POST", `${TASKS}/users/@me/lists`, {
            body: { title: "Shopping" },
            signal: abortSignal,
          });
        }
      }
      list ??= await findList(client, input.list, abortSignal);
      const body = {
        title: input.title,
        ...(input.notes ? { notes: input.notes } : {}),
        ...(input.due ? { due: `${input.due}T00:00:00.000Z` } : {}),
      };
      const created = await client.request<GoogleTask>(
        "POST",
        `${TASKS}/lists/${encodeURIComponent(list.id)}/tasks`,
        { body, signal: abortSignal },
      );
      return { account: client.account.email, task: taskView(created, list, client.account.email) };
    } catch (error) {
      return { error: googleErrorMessage(error) };
    }
  },
});

export const tasksUpdateTool = createTool({
  id: TOOL.tasksUpdate,
  description:
    "Change a to-do in Google Tasks: tick it off (done: true), open it again (done: false), rename it, or change its notes or due day.",
  inputSchema: z.object({
    taskId: z.string(),
    listId: z.string().describe("The task's listId, from tasks_list"),
    account: accountField,
    done: z.boolean().optional(),
    title: z.string().min(1).optional(),
    notes: z.string().optional(),
    due: dayField.nullable().optional().describe("The day it's due, as 2026-12-21; null clears it"),
  }),
  execute: async (input, { abortSignal }): Promise<TaskChangeResult> => {
    try {
      const client = await getGoogleClient(input.account);
      const list = await findList(client, input.listId, abortSignal);
      const body: Record<string, unknown> = {};
      if (input.title !== undefined) body.title = input.title;
      if (input.notes !== undefined) body.notes = input.notes;
      if (input.due !== undefined) body.due = input.due ? `${input.due}T00:00:00.000Z` : null;
      if (input.done === true) body.status = "completed";
      if (input.done === false) {
        body.status = "needsAction";
        body.completed = null;
      }
      const updated = await client.request<GoogleTask>(
        "PATCH",
        `${TASKS}/lists/${encodeURIComponent(list.id)}/tasks/${encodeURIComponent(input.taskId)}`,
        { body, signal: abortSignal },
      );
      return { account: client.account.email, task: taskView(updated, list, client.account.email) };
    } catch (error) {
      return { error: googleErrorMessage(error) };
    }
  },
});

export const tasksDeleteTool = createTool({
  id: TOOL.tasksDelete,
  description: "Delete a to-do from Google Tasks for good. The owner approves it first.",
  inputSchema: z.object({
    taskId: z.string(),
    listId: z.string().describe("The task's listId, from tasks_list"),
    account: accountField,
    title: z.string().optional().describe("The task's title, shown to the owner"),
  }),
  requireApproval: true,
  execute: async (input, { abortSignal }): Promise<TaskChangeResult> => {
    try {
      const client = await getGoogleClient(input.account);
      await client.request(
        "DELETE",
        `${TASKS}/lists/${encodeURIComponent(input.listId)}/tasks/${encodeURIComponent(input.taskId)}`,
        { signal: abortSignal },
      );
      return { account: client.account.email, deleted: true };
    } catch (error) {
      return { error: googleErrorMessage(error) };
    }
  },
});

registerToolset({
  id: "tasks",
  summary:
    "the owner's to-do lists and shopping list: see, add, tick off and change what's on them, such as 'add eggs to the shopping list'",
  describe: async () => {
    const accounts = await describeAccounts(services().db);
    return accounts
      ? `tasks_*: the owner's to-dos in Google Tasks, in ${accounts}. Listing, adding, ticking off and changing happen straight away; deleting is approved by the owner. Things to buy go on the list called Shopping, one task each; it's made if it isn't there yet. Use tasks for to-dos and reminders without a set time; use the calendar for things at a time.`
      : null;
  },
  tools: async () => {
    if (!(await listAccounts(services().db)).length) return {};
    return {
      [TOOL.tasksList]: tasksListTool,
      [TOOL.tasksAdd]: tasksAddTool,
      [TOOL.tasksUpdate]: tasksUpdateTool,
      [TOOL.tasksDelete]: tasksDeleteTool,
    };
  },
});
