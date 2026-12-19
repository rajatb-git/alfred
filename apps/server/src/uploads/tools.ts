import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { registerToolset } from "../agent/toolsets";
import { registerPreparer } from "../chat/prepare";
import { services } from "../services";
import { preprocessAttachments } from "./preprocess";
import { getUpload, readExtract } from "./store";

export const MAX_READ_CHARS = 20_000;
const DEFAULT_READ_CHARS = 8_000;

export const readAttachmentTool = createTool({
  id: TOOL.readAttachment,
  description:
    "Read more of an attached document by its id. Give a page number for PDFs, or start and length (in characters) for other files.",
  inputSchema: z.object({
    id: z.string().describe('The document id, such as "upl_..."'),
    page: z.number().int().min(1).optional().describe("Page number, starting at 1"),
    start: z.number().int().min(0).optional().describe("Character offset to start from"),
    length: z.number().int().min(100).max(MAX_READ_CHARS).optional(),
  }),
  execute: async ({ id, page, start, length }) => {
    const record = await getUpload(services().db, id);
    if (!record) return { error: `There's no attached file with id ${id}.` };
    const extracted = await readExtract(services().config.dataDir, id);
    if (!extracted) return { error: record.extractError ?? "This file has no readable text." };
    if (page !== undefined) {
      if (!extracted.pages?.length) {
        return { error: "This file has no pages. Use start and length instead." };
      }
      const text = extracted.pages[page - 1];
      if (text === undefined) {
        return { error: `Page ${page} doesn't exist; the document has ${extracted.pages.length}.` };
      }
      return {
        name: record.name,
        page,
        pages: extracted.pages.length,
        text: text.slice(0, MAX_READ_CHARS),
      };
    }
    const from = start ?? 0;
    const size = length ?? DEFAULT_READ_CHARS;
    const text = extracted.text.slice(from, from + size);
    return {
      name: record.name,
      start: from,
      end: from + text.length,
      totalChars: extracted.text.length,
      text,
      more: from + text.length < extracted.text.length,
    };
  },
});

registerPreparer(preprocessAttachments);

registerToolset({
  id: "files",
  always: true,
  describe: () =>
    "read_attachment: read further into an attached document when only its start was included.",
  tools: () => ({ [TOOL.readAttachment]: readAttachmentTool }),
});
