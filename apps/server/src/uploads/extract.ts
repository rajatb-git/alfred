import ExcelJS from "exceljs";
import mammoth from "mammoth";
import TurndownService from "turndown";
import { extractText as extractPdfText, getDocumentProxy } from "unpdf";
import { extensionOf } from "./kinds";

export type Extracted = {
  text: string;
  /** Page texts, for documents that have pages (PDF). */
  pages?: string[];
};

/** Text longer than this is kept on disk but never extracted further (about 2M tokens). */
const MAX_CHARS = 8_000_000;

const turndown = () =>
  new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-" });

export function htmlToMarkdown(html: string): string {
  return turndown()
    .remove(["script", "style", "noscript"])
    .turndown(html)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeText(buf: Buffer): string {
  // Strip a UTF-8 BOM; fall back to latin1 when the bytes are not valid UTF-8.
  const text = new TextDecoder("utf-8", { fatal: false }).decode(buf);
  const replacements = (text.match(/\uFFFD/g) ?? []).length;
  const decoded = replacements > text.length / 50 ? buf.toString("latin1") : text;
  return decoded.replace(/^\uFEFF/, "");
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("result" in value && value.result !== undefined)
      return cellText(value.result as ExcelJS.CellValue);
    if ("text" in value && typeof value.text === "string") return value.text;
    if ("richText" in value) return value.richText.map((part) => part.text).join("");
    if ("hyperlink" in value) return String((value as { text?: string }).text ?? value.hyperlink);
    if ("error" in value) return String(value.error);
    return JSON.stringify(value);
  }
  return String(value);
}

const csvCell = (text: string) => (/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

async function extractXlsx(buf: Buffer): Promise<Extracted> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buf as unknown as ArrayBuffer);
  const sections: string[] = [];
  workbook.eachSheet((sheet) => {
    const rows: string[] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const values = Array.isArray(row.values) ? row.values.slice(1) : [];
      rows.push(values.map((value) => csvCell(cellText(value as ExcelJS.CellValue))).join(","));
    });
    sections.push(`## Sheet: ${sheet.name}\n\n${rows.join("\n")}`);
  });
  return { text: sections.join("\n\n") };
}

async function extractPdf(buf: Buffer): Promise<Extracted> {
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractPdfText(pdf, { mergePages: false });
  const pages = (Array.isArray(text) ? text : [text]).map((page) =>
    page.replace(/[ \t]+\n/g, "\n").trim(),
  );
  return { text: pages.join("\n\n"), pages };
}

/** Extracts readable text from a document. Throws for corrupt or unsupported files. */
export async function extractText(buf: Buffer, mime: string, name: string): Promise<Extracted> {
  let result: Extracted;
  if (mime === "application/pdf") {
    result = await extractPdf(buf);
  } else if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    const { value } = await mammoth.convertToHtml({ buffer: buf });
    result = { text: htmlToMarkdown(value) };
  } else if (mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
    result = await extractXlsx(buf);
  } else if (mime === "text/html" || extensionOf(name) === ".html") {
    result = { text: htmlToMarkdown(decodeText(buf)) };
  } else {
    result = { text: decodeText(buf) };
  }
  if (result.text.length > MAX_CHARS) result.text = result.text.slice(0, MAX_CHARS);
  return result;
}
