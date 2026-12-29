import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { UploadRecord } from "@alfred/shared";
import { type Db, one, run } from "../db/client";
import { newId, nowIso } from "../lib/ids";
import { type Extracted, extractText } from "./extract";
import { imageSize, thumbnail } from "./image";
import { kindOf, normaliseMime } from "./kinds";

const ID_PATTERN = /^upl_[0-9A-Za-z]{8,40}$/;

const isUploadId = (id: string): boolean => ID_PATTERN.test(id);

export const uploadsDir = (dataDir: string) => path.join(dataDir, "uploads");

function filePath(dataDir: string, id: string, suffix = ""): string {
  if (!isUploadId(id)) throw new Error("Invalid upload id");
  return path.join(uploadsDir(dataDir), `${id}${suffix}`);
}

type UploadRow = {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: UploadRecord["kind"];
  pages: number | null;
  chars: number | null;
  extract_error: string | null;
  created_at: string;
};

const toRecord = (row: UploadRow): UploadRecord => ({
  id: row.id,
  name: row.name,
  mime: row.mime,
  size: Number(row.size),
  kind: row.kind,
  ...(row.pages !== null ? { pages: Number(row.pages) } : {}),
  ...(row.chars !== null ? { chars: Number(row.chars) } : {}),
  ...(row.extract_error ? { extractError: row.extract_error } : {}),
  createdAt: row.created_at,
});

/** File names are shown and sent to the model; keep them printable and short. */
function cleanFileName(name: string): string {
  const base = path.basename(name.replace(/\\/g, "/"));
  const printable = Array.from(base)
    .filter((ch) => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127 && ch !== "<" && ch !== ">")
    .join("")
    .trim();
  return (printable || "file").slice(0, 200);
}

export async function saveUpload(
  db: Db,
  dataDir: string,
  input: { name: string; mime?: string; data: Buffer },
): Promise<UploadRecord> {
  const name = cleanFileName(input.name);
  const mime = normaliseMime(input.mime, name);
  const kind = kindOf(mime, name);
  const id = newId("upl", 20);
  await fs.mkdir(uploadsDir(dataDir), { recursive: true });
  await fs.writeFile(filePath(dataDir, id), input.data);

  let pages: number | null = null;
  let chars: number | null = null;
  let extractError: string | null = null;
  if (kind === "document") {
    try {
      const extracted = await extractText(input.data, mime, name);
      await fs.writeFile(filePath(dataDir, id, ".json"), JSON.stringify(extracted));
      pages = extracted.pages?.length ?? null;
      chars = extracted.text.length;
      if (!extracted.text.trim()) {
        extractError =
          mime === "application/pdf"
            ? "This PDF has no text layer (it may be a scan)."
            : "This file has no readable text.";
      }
    } catch {
      extractError = "Couldn't read this file. It may be damaged or password-protected.";
    }
  } else if (kind === "image") {
    try {
      const size = await imageSize(input.data);
      if (!size.width) throw new Error("no size");
    } catch {
      extractError = "Couldn't read this image.";
    }
  }

  const createdAt = nowIso();
  await run(
    db,
    `INSERT INTO uploads (id, name, mime, size, kind, sha256, pages, chars, extract_error, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      name,
      mime,
      input.data.length,
      kind,
      createHash("sha256").update(input.data).digest("hex"),
      pages,
      chars,
      extractError,
      createdAt,
    ],
  );
  return (await getUpload(db, id))!;
}

export async function getUpload(db: Db, id: string): Promise<UploadRecord | undefined> {
  if (!isUploadId(id)) return undefined;
  const row = await one<UploadRow>(db, "SELECT * FROM uploads WHERE id = ?", [id]);
  return row ? toRecord(row) : undefined;
}

export async function readUploadBytes(dataDir: string, id: string): Promise<Buffer> {
  return fs.readFile(filePath(dataDir, id));
}

export async function readExtract(dataDir: string, id: string): Promise<Extracted | undefined> {
  try {
    return JSON.parse(await fs.readFile(filePath(dataDir, id, ".json"), "utf8")) as Extracted;
  } catch {
    return undefined;
  }
}

/** A cached WebP thumbnail of an image upload. */
export async function readThumbnail(dataDir: string, id: string): Promise<Buffer> {
  const cached = filePath(dataDir, id, ".thumb.webp");
  try {
    return await fs.readFile(cached);
  } catch {
    const thumb = await thumbnail(await readUploadBytes(dataDir, id));
    await fs.writeFile(cached, thumb);
    return thumb;
  }
}

export async function deleteUpload(db: Db, dataDir: string, id: string): Promise<boolean> {
  if (!isUploadId(id)) return false;
  const removed = await run(db, "DELETE FROM uploads WHERE id = ?", [id]);
  await Promise.all(
    ["", ".json", ".thumb.webp"].map((suffix) =>
      fs.rm(filePath(dataDir, id, suffix), { force: true }),
    ),
  );
  return removed > 0;
}

/** Deletes a file once no chat, product or trip has it any more. */
export async function deleteIfUnused(db: Db, dataDir: string, id: string): Promise<void> {
  const has = `%${id}%`;
  const used = await one(
    db,
    `SELECT id FROM messages WHERE content LIKE ? UNION SELECT id FROM manuals WHERE upload_id = ?
     UNION SELECT id FROM trip_bookings WHERE booking LIKE ? UNION SELECT id FROM trips WHERE page LIKE ?`,
    [has, id, has, has],
  );
  if (!used) await deleteUpload(db, dataDir, id);
}
