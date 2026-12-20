"use client";

import { useAui, useAuiState } from "@assistant-ui/react";
import { useAttachmentSrc } from "@/hooks/use-attachment-src";

export function useAttachmentState() {
  const aui = useAui();
  const isComposer = aui.attachment.source !== "message";
  const src = useAttachmentSrc();

  const isImage = useAuiState((s) => s.attachment.type === "image");
  // A sent file that isn't a picture opens from Alfred in a new tab.
  const openUrl = useAuiState((s) => {
    const part = (s.attachment.content ?? []).find((c) => c.type === "file");
    const data = part?.type === "file" ? part.data : undefined;
    return typeof data === "string" && data.startsWith("/api/uploads/") ? data : undefined;
  });
  const name = useAuiState((s) => s.attachment.name);
  const typeLabel = useAuiState((s) => {
    const type = s.attachment.type;
    switch (type) {
      case "image":
        return "Image";
      case "document":
        return "Document";
      case "file":
        return "File";
      default:
        return type;
    }
  });

  // An attachment on a submission is still being prepared, whether or not the
  // adapter reports progress while it uploads.
  const uploadState = useAuiState((s) =>
    s.attachment.status.type === "incomplete" && s.attachment.status.reason === "error"
      ? "error"
      : s.attachment.status.type === "running" ||
          (s.optional.message?.submission !== undefined && s.attachment.status.type !== "complete")
        ? "uploading"
        : undefined,
  );
  const isUploading = uploadState === "uploading";
  const isError = uploadState === "error";

  const errorMessage = useAuiState((s) =>
    s.attachment.status.type === "incomplete" && s.attachment.status.reason === "error"
      ? (s.attachment.status.message ?? "Upload failed")
      : undefined,
  );

  return {
    isComposer,
    src,
    openUrl: isComposer || src ? undefined : openUrl,
    isImage,
    name,
    typeLabel,
    isUploading,
    isError,
    errorMessage,
  };
}
