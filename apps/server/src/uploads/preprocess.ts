import fs from "node:fs/promises";
import path from "node:path";
import type { ModelInfo, UploadRecord } from "@alfred/shared";
import type { UIMessage } from "ai";
import { services } from "../services";
import type { Extracted } from "./extract";
import { prepareImage } from "./image";
import { getUpload, readExtract, readUploadBytes, uploadsDir } from "./store";

/** Documents up to this size go to the model whole. */
export const WHOLE_DOCUMENT_CHARS = 12_000;
/** Longer documents send an outline and this much of the start. */
export const DOCUMENT_HEAD_CHARS = 4_000;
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

export function documentText(record: UploadRecord, extracted: Extracted | undefined): string {
  const attrs = [
    `id="${record.id}"`,
    `name="${escapeAttr(record.name)}"`,
    ...(record.pages ? [`pages="${record.pages}"`] : []),
  ].join(" ");
  if (record.extractError || !extracted) {
    return `<document ${attrs}>\n${record.extractError ?? "The text of this file isn't available."}\n</document>`;
  }
  const text = extracted.text;
  if (text.length <= WHOLE_DOCUMENT_CHARS) return `<document ${attrs}>\n${text}\n</document>`;
  const headings = outline(extracted);
  return [
    `<document ${attrs} chars="${text.length}" truncated="true">`,
    ...(headings.length ? ["Outline:", ...headings.map((h) => `- ${h}`), ""] : []),
    "Start of the document:",
    text.slice(0, DOCUMENT_HEAD_CHARS),
    "…",
    `This is only the start. Use read_attachment with id "${record.id}"${record.pages ? " and a page number" : " and start/length"} to read the rest before answering about it.`,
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
    return textPart(documentText(record, await readExtract(services().config.dataDir, record.id)));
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
  const out: UIMessage[] = [];
  // Newest first, so the image budget goes to the latest pictures.
  for (const message of [...messages].reverse()) {
    if (!message.parts.some((part) => part.type === "file")) {
      out.push(message);
      continue;
    }
    const parts: Part[] = [];
    for (const part of [...message.parts].reverse()) {
      parts.push(part.type === "file" ? await convertFilePart(part, canSee, imageBudget) : part);
    }
    out.push({ ...message, parts: parts.reverse() });
  }
  return out.reverse();
}
