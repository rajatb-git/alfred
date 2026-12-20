import fs from "node:fs/promises";
import path from "node:path";
import type { ModelInfo, UploadRecord } from "@alfred/shared";
import type { UIMessage } from "ai";
import { services } from "../services";
import type { Extracted } from "./extract";
import { prepareImage } from "./image";
import { getUpload, readExtract, readUploadBytes, uploadsDir } from "./store";

/** How much of the model's context attached documents may fill, at about 3 characters a token. */
const DOCUMENT_SHARE = 0.4;
const CHARS_PER_TOKEN = 3;
/** A document too long for that goes in passages of this size: its start, and those the question needs. */
const PASSAGE_CHARS = 1_500;
/** Only the most recent images go to the model as pictures; older ones become a note. */
export const MAX_IMAGES = 6;

type Part = UIMessage["parts"][number];
type FilePart = Extract<Part, { type: "file" }>;

const UPLOAD_URL = /\/api\/uploads\/(upl_[0-9A-Za-z]+)\/content(?:$|[?#])/;

export function uploadIdFromUrl(url: string): string | undefined {
  return UPLOAD_URL.exec(url)?.[1];
}

const escapeAttr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

const formatSize = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(0)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Headings for text documents, or the first line of each page for PDFs. */
export function outline(extracted: Extracted): string[] {
  if (extracted.pages?.length) {
    return extracted.pages.slice(0, 60).map((page, i) => {
      const first = page.split("\n").find((line) => line.trim()) ?? "";
      return `Page ${i + 1}: ${first.trim().slice(0, 90)}`;
    });
  }
  return extracted.text
    .split("\n")
    .filter((line) => /^#{1,4}\s+\S/.test(line))
    .slice(0, 60)
    .map((line) => line.trim().slice(0, 120));
}

/** Words too common in questions to tell passages apart. */
const COMMON_WORDS = new Set(
  "what which when where whom whose this that these those with from have about there their they them would could should please tell does into your file document attached read rest".split(
    " ",
  ),
);

/**
 * The start of a long document, then the passages sharing the most words with the question, then
 * more from the start, up to `budget` characters, in the document's order. Small models rarely
 * ask for more of a document themselves, so Alfred picks what the question needs.
 */
export function passagesFor(text: string, question: string, budget: number): string {
  const count = Math.ceil(text.length / PASSAGE_CHARS);
  const slots = Math.max(1, Math.floor(budget / PASSAGE_CHARS));
  const passage = (i: number) => text.slice(i * PASSAGE_CHARS, (i + 1) * PASSAGE_CHARS);
  const words = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])].filter(
    (word) => !COMMON_WORDS.has(word),
  );
  const matching = Array.from({ length: count }, (_, i) => {
    const lower = passage(i).toLowerCase();
    return { i, score: words.filter((word) => lower.includes(word)).length };
  })
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((p) => p.i);
  const chosen = new Set<number>();
  for (const i of [0, ...matching, ...Array.from({ length: count }, (_, i) => i)]) {
    if (chosen.size >= slots) break;
    chosen.add(i);
  }
  const lines: string[] = [];
  let previous = -1;
  for (const i of [...chosen].sort((a, b) => a - b)) {
    if (i !== previous + 1) lines.push(`… (from character ${i * PASSAGE_CHARS})`);
    lines.push(passage(i));
    previous = i;
  }
  if (previous !== count - 1) lines.push("…");
  return lines.join("\n");
}

export function documentText(
  record: UploadRecord,
  extracted: Extracted | undefined,
  budget: number,
  question: string,
): string {
  const attrs = [
    `id="${record.id}"`,
    `name="${escapeAttr(record.name)}"`,
    ...(record.pages ? [`pages="${record.pages}"`] : []),
  ].join(" ");
  if (record.extractError || !extracted) {
    return `<document ${attrs}>\n${record.extractError ?? "The text of this file isn't available."}\n</document>`;
  }
  const text = extracted.text;
  if (text.length <= budget) return `<document ${attrs}>\n${text}\n</document>`;
  const headings = outline(extracted).map((h) => `- ${h}`);
  const outlineChars = headings.join("\n").length;
  return [
    `<document ${attrs} chars="${text.length}" truncated="true">`,
    ...(headings.length ? ["Outline:", ...headings, ""] : []),
    passagesFor(text, question, Math.max(PASSAGE_CHARS, budget - outlineChars)),
    `These are only parts of the document: its start and the passages that match the question. Use read_attachment with id "${record.id}"${record.pages ? " and a page number" : " and start/length"} to read other parts before answering about them.`,
    "</document>",
  ].join("\n");
}

async function cachedVisionImage(id: string): Promise<{ data: Buffer; mime: string }> {
  const dir = uploadsDir(services().config.dataDir);
  for (const [ext, mime] of [
    ["jpg", "image/jpeg"],
    ["png", "image/png"],
  ] as const) {
    try {
      return { data: await fs.readFile(path.join(dir, `${id}.vision.${ext}`)), mime };
    } catch {}
  }
  const prepared = await prepareImage(await readUploadBytes(services().config.dataDir, id));
  const ext = prepared.mime === "image/png" ? "png" : "jpg";
  await fs.writeFile(path.join(dir, `${id}.vision.${ext}`), prepared.data).catch(() => undefined);
  return prepared;
}

const textPart = (text: string): Part => ({ type: "text", text });

async function convertFilePart(
  part: FilePart,
  canSee: boolean,
  imageBudget: { left: number },
  document: { budget: number; question: string },
): Promise<Part> {
  const id = uploadIdFromUrl(part.url);
  const name = part.filename ?? "file";
  if (!id) {
    // A file the browser inlined as a data URL (for example a pasted screenshot).
    if (part.url.startsWith("data:image/") && canSee && imageBudget.left > 0) {
      imageBudget.left--;
      return part;
    }
    return textPart(
      part.mediaType.startsWith("image/")
        ? `[Image "${name}" attached. ${canSee ? "It's an older image and isn't shown again." : "The current model can't see images."}]`
        : `[File "${name}" attached, but its contents aren't available.]`,
    );
  }
  const record = await getUpload(services().db, id);
  if (!record) return textPart(`[File "${name}" was attached, but it has since been deleted.]`);
  if (record.kind === "image") {
    if (record.extractError) return textPart(`[Image "${record.name}": ${record.extractError}]`);
    if (!canSee) {
      return textPart(
        `[Image "${record.name}" attached. The current model can't see images, so say so and suggest switching to a model with vision.]`,
      );
    }
    if (imageBudget.left <= 0) {
      return textPart(`[Earlier image "${record.name}", not shown again to save room.]`);
    }
    imageBudget.left--;
    const image = await cachedVisionImage(record.id);
    return {
      type: "file",
      mediaType: image.mime,
      filename: record.name,
      url: `data:${image.mime};base64,${image.data.toString("base64")}`,
    };
  }
  if (record.kind === "document") {
    const extracted = await readExtract(services().config.dataDir, record.id);
    return textPart(documentText(record, extracted, document.budget, document.question));
  }
  return textPart(
    `[File "${record.name}" attached (${record.mime}, ${formatSize(record.size)}). Alfred can't read this kind of file.]`,
  );
}

/** Turns uploaded files into what the model can use: pictures, document text, or a short note. */
export async function preprocessAttachments(
  messages: UIMessage[],
  model: ModelInfo | undefined,
): Promise<UIMessage[]> {
  const canSee = model?.capabilities.vision ?? false;
  const imageBudget = { left: MAX_IMAGES };
  // The files share the documents' part of the context, and a long one is cut to what the
  // latest question needs.
  const { ollamaNumCtx } = services().config;
  const context = Math.min(ollamaNumCtx, model?.contextLength ?? ollamaNumCtx);
  const files = messages.flatMap((m) => m.parts).filter((part) => part.type === "file").length;
  const lastAsk = messages.findLast((m) => m.role === "user");
  const document = {
    budget: Math.max(
      2 * PASSAGE_CHARS,
      Math.floor((context * CHARS_PER_TOKEN * DOCUMENT_SHARE) / Math.max(1, files)),
    ),
    question: (lastAsk?.parts ?? [])
      .map((part) => (part.type === "text" ? part.text : ""))
      .join(" "),
  };
  const out: UIMessage[] = [];
  // Newest first, so the image budget goes to the latest pictures.
  for (const message of [...messages].reverse()) {
    if (!message.parts.some((part) => part.type === "file")) {
      out.push(message);
      continue;
    }
    const parts: Part[] = [];
    for (const part of [...message.parts].reverse()) {
      parts.push(
        part.type === "file" ? await convertFilePart(part, canSee, imageBudget, document) : part,
      );
    }
    out.push({ ...message, parts: parts.reverse() });
  }
  return out.reverse();
}
