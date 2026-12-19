import path from "node:path";
import type { UploadKind } from "@alfred/shared";

const IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/tiff",
  "image/bmp",
  "image/heic",
  "image/heif",
]);

const TEXT_EXTENSIONS = new Set(
  (
    ".txt .md .markdown .rst .log .csv .tsv .json .jsonl .yaml .yml .toml .ini .cfg .conf .env.example " +
    ".xml .html .htm .css .scss .js .jsx .ts .tsx .mjs .cjs .py .rb .go .rs .java .kt .swift .c .h .cpp " +
    ".hpp .cs .php .sh .bash .zsh .fish .ps1 .sql .graphql .proto .lua .r .m .scala .dart .vue .svelte " +
    ".tex .bib .srt .vtt .ics .vcf .eml .dockerfile .makefile .gitignore"
  ).split(/\s+/),
);

const DOCUMENT_MIMES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/json",
  "application/xml",
  "application/x-yaml",
  "application/yaml",
  "application/javascript",
  "application/typescript",
  "application/sql",
  "application/x-sh",
]);

const EXTENSION_MIMES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".html": "text/html",
  ".htm": "text/html",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".heic": "image/heic",
  ".svg": "image/svg+xml",
  ".txt": "text/plain",
};

export function extensionOf(name: string): string {
  const base = path.basename(name).toLowerCase();
  if (base === "dockerfile" || base === "makefile") return `.${base}`;
  return path.extname(base);
}

/** Browsers often send application/octet-stream; the file name is a better guide then. */
export function normaliseMime(mime: string | undefined, name: string): string {
  const clean = (mime ?? "").split(";")[0]!.trim().toLowerCase();
  if (clean && clean !== "application/octet-stream") return clean;
  return (
    EXTENSION_MIMES[extensionOf(name)] ??
    (TEXT_EXTENSIONS.has(extensionOf(name)) ? "text/plain" : "application/octet-stream")
  );
}

export function kindOf(mime: string, name: string): UploadKind {
  if (IMAGE_MIMES.has(mime)) return "image";
  if (mime.startsWith("text/") || DOCUMENT_MIMES.has(mime)) return "document";
  if (mime === "image/svg+xml" || TEXT_EXTENSIONS.has(extensionOf(name))) return "document";
  return "other";
}
