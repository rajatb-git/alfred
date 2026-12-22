import type { DriveFileView, DriveReadResult, DriveSearchResult } from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { registerToolset } from "../../agent/toolsets";
import { services } from "../../services";
import { extractText } from "../../uploads/extract";
import { kindOf, normaliseMime } from "../../uploads/kinds";
import { describeAccounts, listAccounts } from "../accounts";
import { allGoogleClients, getGoogleClient, googleErrorMessage } from "../client";

const FILES = "https://www.googleapis.com/drive/v3/files";
const FIELDS = "id,name,mimeType,modifiedTime,webViewLink,size";
const RESULTS = 10;
const READ_CHARS = 10_000;

type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  webViewLink?: string;
  size?: string;
};

const GOOGLE_TYPE = "application/vnd.google-apps.";
const EXCEL = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** Google's own files have no bytes to download, so each is exported as something readable. */
const EXPORTS: Record<string, string> = {
  document: "text/markdown",
  spreadsheet: EXCEL,
  presentation: "text/plain",
};
const KINDS: Record<string, string> = {
  [`${GOOGLE_TYPE}document`]: "Google Doc",
  [`${GOOGLE_TYPE}spreadsheet`]: "Google Sheet",
  [`${GOOGLE_TYPE}presentation`]: "Google Slides",
  "application/pdf": "PDF",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word document",
  [EXCEL]: "Excel workbook",
};

const fileView = (file: DriveFile, account: string): DriveFileView => ({
  id: file.id,
  account,
  name: file.name,
  kind: KINDS[file.mimeType] ?? (file.mimeType.startsWith("image/") ? "Picture" : "File"),
  modified: file.modifiedTime?.slice(0, 10),
  link: file.webViewLink,
});

const accountField = z.string().optional().describe("Account email or label");

export const driveSearchTool = createTool({
  id: TOOL.driveSearch,
  description:
    "Search the owner's Google Drive by the words in a file or its name, in every connected account (or one). Every word has to be there, so use one to three telling words, such as a company and a year, and try fewer or other words when nothing comes back. Leave query out for the newest files.",
  inputSchema: z.object({
    query: z.string().optional().describe('Such as "insurance car" or "property tax 2025"'),
    account: accountField,
  }),
  execute: async ({ query, account }, { abortSignal }): Promise<DriveSearchResult> => {
    try {
      const clients = account ? [await getGoogleClient(account)] : await allGoogleClients();
      if (!clients.length) return { files: [], error: "No Google account is connected." };
      const words = query?.trim().replace(/[\\']/g, "\\$&");
      const lists: DriveFileView[][] = [];
      const errors: { account: string; error: string }[] = [];
      for (const client of clients) {
        try {
          const found = await client.request<{ files?: DriveFile[] }>("GET", FILES, {
            query: {
              q: [
                "trashed = false",
                `mimeType != '${GOOGLE_TYPE}folder'`,
                ...(words ? [`fullText contains '${words}'`] : []),
              ].join(" and "),
              // Drive sorts a search by how well files match, and refuses any other order.
              ...(words ? {} : { orderBy: "modifiedTime desc" }),
              pageSize: RESULTS,
              fields: `files(${FIELDS})`,
              supportsAllDrives: true,
              includeItemsFromAllDrives: true,
            },
            signal: abortSignal,
          });
          lists.push((found.files ?? []).map((file) => fileView(file, client.account.email)));
        } catch (error) {
          errors.push({ account: client.account.email, error: googleErrorMessage(error) });
        }
      }
      // The best of each account, then the second best, and so on.
      const files = Array.from({ length: RESULTS }, (_, i) => lists.flatMap((l) => l[i] ?? []))
        .flat()
        .slice(0, RESULTS);
      return { files, ...(errors.length ? { errors } : {}) };
    } catch (error) {
      return { files: [], error: googleErrorMessage(error) };
    }
  },
});

export const driveReadTool = createTool({
  id: TOOL.driveRead,
  description:
    "Read a file from Google Drive by its id and account from drive_search: Google Docs, Sheets and Slides, PDFs, Word, Excel and text. A long one comes in parts: pass next from the last answer as start to go on.",
  inputSchema: z.object({
    id: z.string(),
    account: accountField.describe("The account the search result named"),
    start: z.number().int().min(0).optional(),
  }),
  execute: async (
    { id, account, start = 0 },
    { abortSignal: signal },
  ): Promise<DriveReadResult> => {
    let view: DriveFileView | undefined;
    try {
      const client = await getGoogleClient(account);
      const url = `${FILES}/${encodeURIComponent(id)}`;
      const file = await client.request<DriveFile>("GET", url, {
        query: { fields: FIELDS, supportsAllDrives: true },
        signal,
      });
      view = fileView(file, client.account.email);
      const { uploadMaxBytes } = services().config;
      let mime = normaliseMime(file.mimeType, file.name);
      let data: Buffer;
      if (mime.startsWith(GOOGLE_TYPE)) {
        const type = EXPORTS[mime.slice(GOOGLE_TYPE.length)];
        if (!type) return { file: view, error: "Alfred can't read this kind of Google file." };
        mime = type;
        data = await client.request("GET", `${url}/export`, {
          query: { mimeType: type },
          bytes: true,
          signal,
        });
      } else {
        if (kindOf(mime, file.name) !== "document") {
          return { file: view, error: "It isn't a document, so there's no text to read in it." };
        }
        if (Number(file.size) > uploadMaxBytes) {
          return { file: view, error: "It's too large for Alfred to read." };
        }
        data = await client.request("GET", url, {
          query: { alt: "media", supportsAllDrives: true },
          bytes: true,
          signal,
        });
      }
      const { text } = await extractText(data, mime, file.name).catch(() => {
        throw new Error("It may be damaged or password-protected.");
      });
      if (!text.trim()) {
        return { file: view, error: "It has no text to read, so it may be a scan." };
      }
      const end = start + READ_CHARS;
      return {
        file: view,
        text: text.slice(start, end),
        ...(text.length > end ? { next: end } : {}),
      };
    } catch (error) {
      return { file: view, error: googleErrorMessage(error) };
    }
  },
});

registerToolset({
  id: "drive",
  summary:
    "the owner's own papers and files: when insurance renews, what a lease or contract says, tax bills, receipts, guarantees, notes and spreadsheets. They're in Google Drive",
  describe: async () => {
    const accounts = await describeAccounts(services().db);
    return accounts
      ? `drive_*: the owner's files in Google Drive, in ${accounts}. Find files with drive_search, then read the likeliest with drive_read before answering, as a name isn't enough for a date or an amount. Name the file you answered from and link to it. Alfred can't change or add files.`
      : null;
  },
  tools: async () => {
    if (!(await listAccounts(services().db)).length) return {};
    return { [TOOL.driveSearch]: driveSearchTool, [TOOL.driveRead]: driveReadTool };
  },
});
