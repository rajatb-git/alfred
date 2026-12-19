import type {
  GoogleAccountRecord,
  KeepChangeResult,
  KeepNotesResult,
  KeepNoteView,
} from "@alfred/shared";
import { KEEP_SCOPE, TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { registerToolset } from "../../agent/toolsets";
import { services } from "../../services";
import { listAccounts } from "../accounts";
import {
  clientFor,
  GoogleApiError,
  type GoogleClient,
  getGoogleClient,
  googleErrorMessage,
} from "../client";

export const KEEP = "https://keep.googleapis.com/v1";
/** Three pages of 100 is more notes than any question needs. */
const MAX_PAGES = 3;

export type KeepNote = {
  name: string;
  title?: string;
  updateTime?: string;
  body?: {
    text?: { text?: string };
    list?: { listItems?: { text?: { text?: string }; checked?: boolean }[] };
  };
};

const accountField = z
  .string()
  .optional()
  .describe("Account email or label; leave out for the default (or all, when listing)");

function noteView(note: KeepNote, account: string): KeepNoteView {
  const items = note.body?.list?.listItems?.map((item) => ({
    text: item.text?.text ?? "",
    checked: Boolean(item.checked),
  }));
  return {
    id: note.name,
    account,
    title: note.title || "(no title)",
    ...(note.body?.text?.text ? { text: note.body.text.text } : {}),
    ...(items?.length ? { items } : {}),
    ...(note.updateTime ? { updatedAt: note.updateTime } : {}),
  };
}

/** The accounts the owner turned Keep on for, in Settings. */
async function keepAccounts(): Promise<GoogleAccountRecord[]> {
  return (await listAccounts(services().db)).filter((a) => a.scopes.includes(KEEP_SCOPE));
}

/** The account a tool names, or the default one that has Keep turned on. */
async function keepClient(accountRef: string | undefined): Promise<GoogleClient> {
  if (accountRef) {
    const client = await getGoogleClient(accountRef);
    if (!client.account.scopes.includes(KEEP_SCOPE)) {
      throw new Error(
        `Keep isn't turned on for ${client.account.email}. Turn it on in Settings, under Google accounts.`,
      );
    }
    return client;
  }
  const accounts = await keepAccounts();
  const chosen = accounts.find((a) => a.isDefault) ?? accounts[0];
  if (!chosen) {
    throw new Error(
      "Keep isn't turned on for any account. Turn it on in Settings, under Google accounts.",
    );
  }
  return clientFor(chosen);
}

/** What to say when Keep fails. Google refuses Keep for many personal accounts. */
function keepError(error: unknown, account?: string): string {
  if (error instanceof GoogleApiError && (error.status === 403 || error.status === 400)) {
    return `Google wouldn't open Keep for ${account ?? "this account"}. Google's Keep API works with Google Workspace accounts and may refuse personal ones. Google Tasks works with every account.`;
  }
  return googleErrorMessage(error);
}

export const keepListNotesTool = createTool({
  id: TOOL.keepListNotes,
  description:
    "List the owner's Google Keep notes, with their text and checklists. A search keeps only notes that mention every word of it.",
  inputSchema: z.object({
    search: z.string().optional(),
    account: accountField,
  }),
  execute: async (input, { abortSignal }): Promise<KeepNotesResult> => {
    try {
      const clients = input.account
        ? [await keepClient(input.account)]
        : (await keepAccounts()).map(clientFor);
      if (!clients.length) {
        return {
          notes: [],
          error:
            "Keep isn't turned on for any account. Turn it on in Settings, under Google accounts.",
        };
      }

      const notes: KeepNoteView[] = [];
      const errors: { account: string; error: string }[] = [];
      for (const client of clients) {
        const account = client.account.email;
        try {
          let pageToken: string | undefined;
          for (let page = 0; page < MAX_PAGES; page++) {
            const result = await client.request<{ notes?: KeepNote[]; nextPageToken?: string }>(
              "GET",
              `${KEEP}/notes`,
              { query: { pageSize: 100, pageToken }, signal: abortSignal },
            );
            for (const note of result.notes ?? []) notes.push(noteView(note, account));
            pageToken = result.nextPageToken;
            if (!pageToken) break;
          }
        } catch (error) {
          errors.push({ account, error: keepError(error, account) });
        }
      }

      const words = (input.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const found = notes.filter((note) => {
        const text = [note.title, note.text, ...(note.items ?? []).map((i) => i.text)]
          .join(" ")
          .toLowerCase();
        return words.every((word) => text.includes(word));
      });
      found.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
      return errors.length ? { notes: found, errors } : { notes: found };
    } catch (error) {
      return { notes: [], error: keepError(error, input.account) };
    }
  },
});

export const keepCreateNoteTool = createTool({
  id: TOOL.keepCreateNote,
  description:
    "Make a new Google Keep note: plain text, or a checklist when items are given. Keep can't change a note after it's made.",
  inputSchema: z.object({
    title: z.string().min(1),
    text: z.string().optional(),
    items: z.array(z.string().min(1)).optional().describe("Checklist lines, for a list note"),
    account: accountField,
  }),
  execute: async (input, { abortSignal }): Promise<KeepChangeResult> => {
    let account = input.account;
    try {
      const client = await keepClient(input.account);
      account = client.account.email;
      const body = input.items?.length
        ? {
            list: {
              listItems: input.items.map((text) => ({ text: { text }, checked: false })),
            },
          }
        : { text: { text: input.text ?? "" } };
      const created = await client.request<KeepNote>("POST", `${KEEP}/notes`, {
        body: { title: input.title, body },
        signal: abortSignal,
      });
      return { account, note: noteView(created, account) };
    } catch (error) {
      return { error: keepError(error, account) };
    }
  },
});

export const keepDeleteNoteTool = createTool({
  id: TOOL.keepDeleteNote,
  description: "Delete a Google Keep note for good. The owner approves it first.",
  inputSchema: z.object({
    noteId: z
      .string()
      .regex(/^notes\/[\w-]+$/)
      .describe("The note's id, as notes/abc123"),
    account: accountField,
    title: z.string().optional().describe("The note's title, shown to the owner"),
  }),
  requireApproval: true,
  execute: async (input, { abortSignal }): Promise<KeepChangeResult> => {
    let account = input.account;
    try {
      const client = await keepClient(input.account);
      account = client.account.email;
      await client.request("DELETE", `${KEEP}/${input.noteId}`, { signal: abortSignal });
      return { account, deleted: true };
    } catch (error) {
      return { error: keepError(error, account) };
    }
  },
});

registerToolset({
  id: "keep",
  describe: async () => {
    const accounts = await keepAccounts();
    if (!accounts.length) return null;
    const emails = accounts.map((a) => a.email).join(", ");
    return `keep_*: the owner's Google Keep notes in ${emails}. Listing and making notes happen straight away; deleting is approved by the owner. Keep can't change a note once made, so for a to-do the owner will tick off, prefer tasks.`;
  },
  tools: async () => {
    if (!(await keepAccounts()).length) return {};
    return {
      [TOOL.keepListNotes]: keepListNotesTool,
      [TOOL.keepCreateNote]: keepCreateNoteTool,
      [TOOL.keepDeleteNote]: keepDeleteNoteTool,
    };
  },
});
