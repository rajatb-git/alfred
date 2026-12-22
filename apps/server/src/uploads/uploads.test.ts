import type { ModelInfo, UploadRecord } from "@alfred/shared";
import type { UIMessage } from "ai";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { makeDocx, makePdf, makePng, makeXlsx, uploadForm } from "../testing/fixtures";
import { createHarness } from "../testing/harness";
import { FAKE_MODEL_INFO } from "../testing/mock-model";
import { extractText } from "./extract";
import { preprocessAttachments } from "./preprocess";
import { uploadRoutes } from "./routes";
import { readAttachmentTool } from "./tools";

const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const blind: ModelInfo = {
  ...FAKE_MODEL_INFO,
  id: "blind:latest",
  capabilities: { vision: false, tools: true, thinking: false },
};

async function upload(
  h: Awaited<ReturnType<typeof createHarness>>,
  name: string,
  type: string,
  data: Buffer,
) {
  const res = await h.request("/api/uploads", {
    method: "POST",
    body: uploadForm(name, type, data),
  });
  return { res, record: res.ok ? ((await res.json()) as UploadRecord) : undefined };
}

const withFile = (record: UploadRecord, question = "What's in this?"): UIMessage => ({
  id: "m1",
  role: "user",
  parts: [
    { type: "text", text: question },
    {
      type: "file",
      mediaType: record.mime,
      filename: record.name,
      url: `/api/uploads/${record.id}/content`,
    },
  ],
});

const runTool = (input: Record<string, unknown>) =>
  // biome-ignore lint/suspicious/noExplicitAny: Mastra's execute context isn't needed by this tool
  (readAttachmentTool.execute as any)(input, {}) as Promise<Record<string, unknown>>;

describe("extractText", () => {
  it("reads each kind of document", async () => {
    const pdf = await extractText(makePdf(["Hello from page one", "And page two"]), PDF, "a.pdf");
    expect(pdf.pages).toEqual(["Hello from page one", "And page two"]);

    const docx = await extractText(
      await makeDocx("Quarterly plan", "Ship the thing."),
      DOCX,
      "b.docx",
    );
    expect(docx.text).toContain("# Quarterly plan");
    expect(docx.text).toContain("Ship the thing.");

    const xlsx = await extractText(
      await makeXlsx([
        ["Item", "Cost"],
        ["Rent, flat", 1200],
      ]),
      XLSX,
      "c.xlsx",
    );
    expect(xlsx.text).toContain("## Sheet: Budget");
    expect(xlsx.text).toContain('Item,Cost\n"Rent, flat",1200');

    const csv = await extractText(Buffer.from("\uFEFFa,b\n1,2\n"), "text/csv", "d.csv");
    expect(csv.text).toBe("a,b\n1,2\n");

    const html = await extractText(
      Buffer.from("<h2>Title</h2><script>alert(1)</script><p>Body <b>bold</b></p>"),
      "text/html",
      "e.html",
    );
    expect(html.text).toBe("## Title\n\nBody **bold**");
  });
});

describe("uploads", () => {
  it("stores a document with its page count and serves it back", async () => {
    const h = await createHarness({ routes: [uploadRoutes] });
    const pdf = makePdf(["One", "Two", "Three"]);
    const { res, record } = await upload(h, "notes.pdf", PDF, pdf);
    expect(res.status).toBe(201);
    expect(record).toMatchObject({ name: "notes.pdf", kind: "document", pages: 3, mime: PDF });

    const content = await h.request(`/api/uploads/${record!.id}/content`);
    expect(content.headers.get("content-type")).toBe(PDF);
    expect(Buffer.from(await content.arrayBuffer()).equals(pdf)).toBe(true);
  });

  it("refuses files over the size limit with 413", async () => {
    const h = await createHarness({ routes: [uploadRoutes], env: { UPLOAD_MAX_MB: "1" } });
    const { res } = await upload(
      h,
      "big.bin",
      "application/octet-stream",
      Buffer.alloc(1.2 * 1024 * 1024),
    );
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: string }).error).toBe("Files can be up to 1 MB.");
  });

  it("keeps a corrupt PDF but notes that it couldn't be read", async () => {
    const h = await createHarness({ routes: [uploadRoutes] });
    const { record } = await upload(h, "broken.pdf", PDF, Buffer.from("%PDF-1.4 garbage"));
    expect(record?.extractError).toMatch(/Couldn't read this file/);
  });

  it("downloads HTML instead of rendering it, so an upload can't run script", async () => {
    const h = await createHarness({ routes: [uploadRoutes] });
    const { record } = await upload(h, "page.html", "text/html", Buffer.from("<script>x</script>"));
    const res = await h.request(`/api/uploads/${record!.id}/content`);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
  });

  it("serves a small preview of an image", async () => {
    const h = await createHarness({ routes: [uploadRoutes] });
    const { record } = await upload(h, "photo.png", "image/png", await makePng());
    expect(record?.kind).toBe("image");
    const res = await h.request(`/api/uploads/${record!.id}/preview`);
    expect(res.headers.get("content-type")).toBe("image/webp");
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect(Math.max(meta.width!, meta.height!)).toBe(320);
  });

  it("needs a session", async () => {
    const h = await createHarness({ routes: [uploadRoutes] });
    const res = await h.anonymous("/api/uploads", {
      method: "POST",
      body: uploadForm("a.txt", "text/plain", Buffer.from("hi")),
    });
    expect(res.status).toBe(401);
  });
});

describe("preprocessAttachments", () => {
  it("sends images to a vision model, shrunk to 1568 px", async () => {
    const h = await createHarness({ routes: [uploadRoutes] });
    const { record } = await upload(h, "wide.png", "image/png", await makePng(3000, 1000));
    const [message] = await preprocessAttachments([withFile(record!)], FAKE_MODEL_INFO);
    const part = message!.parts[1] as { type: string; url: string; mediaType: string };
    expect(part.type).toBe("file");
    expect(part.mediaType).toBe("image/jpeg");
    const bytes = Buffer.from(part.url.split(",")[1]!, "base64");
    expect((await sharp(bytes).metadata()).width).toBe(1568);
  });

  it("tells a model without vision that an image is there", async () => {
    const h = await createHarness({ routes: [uploadRoutes] });
    const { record } = await upload(h, "photo.png", "image/png", await makePng(100, 100));
    const [message] = await preprocessAttachments([withFile(record!)], blind);
    expect(message!.parts[1]).toEqual({
      type: "text",
      text: expect.stringContaining(
        `Image "photo.png" attached. The current model can't see images`,
      ),
    });
  });

  it("includes a short document whole", async () => {
    const h = await createHarness({ routes: [uploadRoutes] });
    const { record } = await upload(h, "todo.md", "text/markdown", Buffer.from("# Todo\n\n- milk"));
    const [message] = await preprocessAttachments([withFile(record!)], blind);
    expect((message!.parts[1] as { text: string }).text).toBe(
      `<document id="${record!.id}" name="todo.md">\n# Todo\n\n- milk\n</document>`,
    );
  });

  it("sends the outline and start of a document too long for the model, and read_attachment reads page 2", async () => {
    // The sizes below are measured against a 16,384-token context.
    const h = await createHarness({ routes: [uploadRoutes], env: { OLLAMA_NUM_CTX: "16384" } });
    const body = Array.from(
      { length: 45 },
      (_, i) => `Line ${i} of a long report, written out in full.`,
    );
    const pdf = makePdf([
      ["Introduction", ...body].join("\n"),
      ["Second page text", ...body].join("\n"),
      ...Array.from({ length: 28 }, (_, i) => [`Chapter ${i + 3}`, ...body].join("\n")),
    ]);
    const { record } = await upload(h, "report.pdf", PDF, pdf);
    const [message] = await preprocessAttachments([withFile(record!)], blind);
    const text = (message!.parts[1] as { text: string }).text;
    expect(text).toContain('truncated="true"');
    expect(text).toContain("Page 1: Introduction");
    expect(text).toContain("Page 2: Second page text");
    // Documents may fill 40% of the model's context, at about 3 characters a token.
    expect(text.length).toBeLessThan(16_384 * 3 * 0.4 + 1000);
    expect(text).toContain(`Use read_attachment with id "${record!.id}" and a page number`);

    const page = await runTool({ id: record!.id, page: 2 });
    expect(page).toMatchObject({ page: 2, pages: 30 });
    expect(String(page.text).startsWith("Second page text")).toBe(true);

    expect(await runTool({ id: record!.id, page: 31 })).toEqual({
      error: "Page 31 doesn't exist; the document has 30.",
    });
  });

  it("sends a long document whole when it fits, and otherwise the passages the question needs", async () => {
    // The sizes below are measured against a 16,384-token context.
    const h = await createHarness({ routes: [uploadRoutes], env: { OLLAMA_NUM_CTX: "16384" } });
    const filler = (lines: number) =>
      Array.from({ length: lines }, (_, i) => `Line ${i}: minutes of the weekly meeting.`).join(
        "\n",
      );
    const medium = await upload(h, "medium.txt", "text/plain", Buffer.from(filler(300)));
    const [whole] = await preprocessAttachments([withFile(medium.record!)], blind);
    expect((whole!.parts[1] as { text: string }).text).not.toContain("truncated");

    const ending = "FINAL NOTE: the project lead is Priya Raman.";
    const long = await upload(
      h,
      "long.txt",
      "text/plain",
      Buffer.from(`${filler(2000)}\n${ending}\n${filler(40)}`),
    );
    const question = "Who is the project lead named in the final note?";
    const [message] = await preprocessAttachments([withFile(long.record!, question)], blind);
    const text = (message!.parts[1] as { text: string }).text;
    expect(text).toContain('truncated="true"');
    expect(text).toContain("Line 0: minutes");
    expect(text).toContain(ending);
    expect(text.length).toBeLessThan(16_384 * 3 * 0.4 + 1000);
    expect(text).toContain(`Use read_attachment with id "${long.record!.id}" and start/length`);
  });

  it("reads a text document by character range", async () => {
    const h = await createHarness({ routes: [uploadRoutes] });
    const { record } = await upload(
      h,
      "log.txt",
      "text/plain",
      Buffer.from("abcdefghij".repeat(100)),
    );
    const slice = await runTool({ id: record!.id, start: 5, length: 100 });
    expect(slice).toMatchObject({ start: 5, end: 105, totalChars: 1000, more: true });
    expect(String(slice.text).slice(0, 5)).toBe("fghij");
  });
});
