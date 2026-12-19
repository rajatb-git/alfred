import { bodyLimit } from "hono/body-limit";
import type { ProtectedRoutes } from "../app";
import { deleteUpload, getUpload, readThumbnail, readUploadBytes, saveUpload } from "./store";

/** Types the browser may show inline; everything else downloads, so an upload can't run script. */
const INLINE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "application/pdf",
  "text/plain",
]);

const MULTIPART_OVERHEAD = 64 * 1024;

export const uploadRoutes: ProtectedRoutes = (app, s) => {
  const maxBytes = s.config.uploadMaxBytes;
  const tooLarge = `Files can be up to ${Math.round(maxBytes / 1024 / 1024)} MB.`;

  app.post(
    "/api/uploads",
    bodyLimit({
      maxSize: maxBytes + MULTIPART_OVERHEAD,
      onError: (c) => c.json({ error: tooLarge }, 413),
    }),
    async (c) => {
      const form = await c.req.parseBody().catch(() => null);
      const file = form?.file;
      if (!(file instanceof File))
        return c.json({ error: "Send the file in a 'file' field." }, 400);
      if (file.size > maxBytes) return c.json({ error: tooLarge }, 413);
      if (file.size === 0) return c.json({ error: "That file is empty." }, 400);
      const record = await saveUpload(s.db, s.config.dataDir, {
        name: file.name,
        mime: file.type,
        data: Buffer.from(await file.arrayBuffer()),
      });
      return c.json(record, 201);
    },
  );

  app.get("/api/uploads/:id", async (c) => {
    const record = await getUpload(s.db, c.req.param("id"));
    return record ? c.json(record) : c.json({ error: "No such file" }, 404);
  });

  app.get("/api/uploads/:id/content", async (c) => {
    const record = await getUpload(s.db, c.req.param("id"));
    if (!record) return c.json({ error: "No such file" }, 404);
    const bytes = await readUploadBytes(s.config.dataDir, record.id);
    const inline = INLINE_TYPES.has(record.mime);
    const disposition = `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(record.name)}`;
    return c.body(new Uint8Array(bytes), 200, {
      "Content-Type": inline ? record.mime : "application/octet-stream",
      "Content-Disposition": disposition,
      "Content-Security-Policy":
        "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
      "Cache-Control": "private, max-age=31536000, immutable",
    });
  });

  app.get("/api/uploads/:id/preview", async (c) => {
    const record = await getUpload(s.db, c.req.param("id"));
    if (record?.kind !== "image" || record.extractError) {
      return c.json({ error: "No preview" }, 404);
    }
    const thumb = await readThumbnail(s.config.dataDir, record.id);
    return c.body(new Uint8Array(thumb), 200, {
      "Content-Type": "image/webp",
      "Cache-Control": "private, max-age=31536000, immutable",
    });
  });

  app.delete("/api/uploads/:id", async (c) => {
    const deleted = await deleteUpload(s.db, s.config.dataDir, c.req.param("id"));
    return deleted ? c.body(null, 204) : c.json({ error: "No such file" }, 404);
  });
};
