import type { UploadRecord } from "@alfred/shared";
import type {
  Attachment,
  AttachmentAdapter,
  CompleteAttachment,
  PendingAttachment,
} from "@assistant-ui/react";
import { SESSION_ENDED_EVENT } from "@/lib/api";

export const uploadUrl = (id: string) => `/api/uploads/${id}/content`;

type Kind = "image" | "document" | "file";

const DOCUMENT_TYPES = /^(text\/|application\/(pdf|json|xml|vnd\.openxmlformats))/;
const DOCUMENT_EXT =
  /\.(pdf|svg|docx|xlsx|csv|tsv|md|txt|json|ya?ml|html?|xml|log|[jt]sx?|py|go|rs|java|rb|sh|sql)$/i;

export function attachmentKind(file: { name: string; type: string }): Kind {
  if (file.type.startsWith("image/") && file.type !== "image/svg+xml") return "image";
  if (DOCUMENT_TYPES.test(file.type) || DOCUMENT_EXT.test(file.name)) return "document";
  return "file";
}

/** The message part Alfred's server expects for an uploaded file. */
export function uploadToContent(record: UploadRecord): CompleteAttachment["content"] {
  return [
    {
      type: "file",
      data: uploadUrl(record.id),
      mimeType: record.mime,
      filename: record.name,
      // A relative URL is an id to assistant-ui: it goes on the wire untouched.
      sourceType: "id",
    },
  ];
}

export type UploadFn = (
  file: File,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
) => Promise<UploadRecord>;

/** Uploads with XMLHttpRequest, because fetch can't report upload progress. */
export const xhrUpload: UploadFn = (file, onProgress, signal) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/uploads");
    xhr.withCredentials = true;
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status === 201) return resolve(xhr.response as UploadRecord);
      if (xhr.status === 401) window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
      const message = (xhr.response as { error?: string } | null)?.error;
      reject(new Error(message ?? `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection and try again."));
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });

type Entry = {
  promise: Promise<UploadRecord>;
  controller: AbortController;
  record?: UploadRecord;
};

/**
 * Starts uploading as soon as a file is added, so it's usually done by the time the message is
 * sent. Progress shows on the attachment tile.
 */
export class AlfredAttachmentAdapter implements AttachmentAdapter {
  accept = "*";
  private entries = new Map<string, Entry>();

  constructor(
    private readonly upload: UploadFn = xhrUpload,
    private readonly onRecord?: (record: UploadRecord) => void,
  ) {}

  async *add({ file }: { file: File }): AsyncGenerator<PendingAttachment, void> {
    const id = crypto.randomUUID();
    const base = {
      id,
      type: attachmentKind(file),
      name: file.name,
      contentType: file.type || undefined,
      file,
    };
    let progress = 0;
    let wake: (() => void) | undefined;
    const controller = new AbortController();
    const promise = this.upload(
      file,
      (fraction) => {
        progress = fraction;
        wake?.();
      },
      controller.signal,
    );
    const entry: Entry = { promise, controller };
    this.entries.set(id, entry);
    let settled = false;
    promise.then(
      (record) => {
        entry.record = record;
        settled = true;
        wake?.();
      },
      () => {
        settled = true;
        wake?.();
      },
    );

    yield { ...base, status: { type: "running", reason: "uploading", progress: 0 } };
    while (!settled) {
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
      if (!settled) {
        yield { ...base, status: { type: "running", reason: "uploading", progress } };
      }
    }
    try {
      const record = await promise;
      this.onRecord?.(record);
      yield { ...base, status: { type: "requires-action", reason: "composer-send" } };
    } catch (error) {
      this.entries.delete(id);
      yield {
        ...base,
        status: {
          type: "incomplete",
          reason: "error",
          message: error instanceof Error ? error.message : "Upload failed",
        },
      };
    }
  }

  async send(attachment: PendingAttachment): Promise<CompleteAttachment> {
    const entry = this.entries.get(attachment.id);
    if (!entry) throw new Error(`${attachment.name} didn't upload. Remove it and try again.`);
    const record = entry.record ?? (await entry.promise);
    return { ...attachment, status: { type: "complete" }, content: uploadToContent(record) };
  }

  async remove(attachment: Attachment): Promise<void> {
    const entry = this.entries.get(attachment.id);
    if (!entry) return;
    this.entries.delete(attachment.id);
    if (!entry.record) {
      entry.controller.abort();
      return;
    }
    // Not sent yet, so nothing refers to the file: delete it from the server.
    await fetch(`/api/uploads/${entry.record.id}`, { method: "DELETE" }).catch(() => undefined);
  }
}
