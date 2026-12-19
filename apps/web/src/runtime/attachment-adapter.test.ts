import type { UploadRecord } from "@alfred/shared";
import type { PendingAttachment } from "@assistant-ui/react";
import { describe, expect, it } from "vitest";
import { AlfredAttachmentAdapter, attachmentKind, type UploadFn } from "./attachment-adapter";

const record: UploadRecord = {
  id: "upl_abc123def456",
  name: "plan.pdf",
  mime: "application/pdf",
  size: 1234,
  kind: "document",
  pages: 3,
  createdAt: "2026-12-19T00:00:00.000Z",
};

async function collect(gen: AsyncGenerator<PendingAttachment, void>) {
  const states: PendingAttachment[] = [];
  for await (const state of gen) states.push(state);
  return states;
}

describe("AlfredAttachmentAdapter", () => {
  it("reports progress, then sends a file part pointing at the upload", async () => {
    const upload: UploadFn = async (_file, onProgress) => {
      onProgress(0.5);
      await new Promise((r) => setTimeout(r, 5));
      return record;
    };
    const adapter = new AlfredAttachmentAdapter(upload);
    const file = new File(["%PDF"], "plan.pdf", { type: "application/pdf" });
    const states = await collect(adapter.add({ file }));
    expect(states[0]!.status).toEqual({ type: "running", reason: "uploading", progress: 0 });
    expect(states.at(-1)!.status).toEqual({ type: "requires-action", reason: "composer-send" });
    expect(states.every((s) => s.id === states[0]!.id)).toBe(true);

    const complete = await adapter.send(states.at(-1)!);
    expect(complete.status).toEqual({ type: "complete" });
    expect(complete.content).toEqual([
      {
        type: "file",
        data: "/api/uploads/upl_abc123def456/content",
        mimeType: "application/pdf",
        filename: "plan.pdf",
        sourceType: "id",
      },
    ]);
  });

  it("marks the attachment as failed with the server's reason", async () => {
    const adapter = new AlfredAttachmentAdapter(async () => {
      throw new Error("Files can be up to 50 MB.");
    });
    const states = await collect(adapter.add({ file: new File(["x"], "big.bin") }));
    expect(states.at(-1)!.status).toEqual({
      type: "incomplete",
      reason: "error",
      message: "Files can be up to 50 MB.",
    });
  });

  it("sorts files into images, documents and other files", () => {
    expect(attachmentKind({ name: "a.png", type: "image/png" })).toBe("image");
    expect(attachmentKind({ name: "a.svg", type: "image/svg+xml" })).toBe("document");
    expect(attachmentKind({ name: "report.docx", type: "" })).toBe("document");
    expect(attachmentKind({ name: "song.mp3", type: "audio/mpeg" })).toBe("file");
  });
});
