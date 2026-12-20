import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { createHarness } from "../testing/harness";
import { cachedFavicon, decodeIco, iconLinks, iconToPng, normaliseHost } from "./favicon";
import { webRoutes } from "./routes";

/** A one-image .ico holding a 2×2 DIB. Pixels are given top row first as [r, g, b, a]. */
function makeIco(pixels: number[][], bpp: 24 | 32, mask = [0, 0, 0, 0]): Buffer {
  const width = 2;
  const height = 2;
  const rowBytes = Math.ceil((width * bpp) / 32) * 4;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(width, 4);
  header.writeInt32LE(height * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(bpp, 14);
  const xor = Buffer.alloc(rowBytes * height);
  const and = Buffer.alloc(4 * height);
  for (let y = 0; y < height; y++) {
    const row = (height - 1 - y) * rowBytes;
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixels[y * width + x]!;
      const o = row + x * (bpp / 8);
      xor[o] = b!;
      xor[o + 1] = g!;
      xor[o + 2] = r!;
      if (bpp === 32) xor[o + 3] = a!;
      if (mask[y * width + x]) and[(height - 1 - y) * 4] |= 0x80 >> x;
    }
  }
  const image = Buffer.concat([header, xor, and]);
  const dir = Buffer.alloc(22);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(1, 4);
  dir[6] = width;
  dir[7] = height;
  dir.writeUInt16LE(bpp, 12);
  dir.writeUInt32LE(image.length, 14);
  dir.writeUInt32LE(22, 18);
  return Buffer.concat([dir, image]);
}

async function pixel(png: Buffer, x: number, y: number) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const o = (y * info.width + x) * 4;
  return { width: info.width, height: info.height, rgba: [...data.subarray(o, o + 4)] };
}

describe("favicons", () => {
  it("only accepts public-looking host names", () => {
    expect(normaliseHost("WWW.Example.com")).toBe("example.com");
    expect(normaliseHost("en.wikipedia.org")).toBe("en.wikipedia.org");
    for (const bad of ["127.0.0.1", "localhost", "intranet", "a..b.com", "-x.com", "x.com/path"]) {
      expect(normaliseHost(bad)).toBeUndefined();
    }
  });

  it("ranks touch icons and large PNGs above .ico files", () => {
    const html = `<html><head>
      <link rel="icon" href="/favicon.ico">
      <link rel="icon" type="image/png" sizes="16x16" href="/tiny.png">
      <link rel="apple-touch-icon" href="/touch.png">
      <link rel="icon" type="image/png" sizes="96x96" href="https://cdn.example.com/big.png">
      <link rel="stylesheet" href="/site.css">
    </head></html>`;
    expect(iconLinks(html, "https://example.com/start")).toEqual([
      "https://example.com/touch.png",
      "https://cdn.example.com/big.png",
      "https://example.com/tiny.png",
      "https://example.com/favicon.ico",
    ]);
  });

  it("decodes a 32-bit .ico with its own alpha", async () => {
    const ico = makeIco(
      [
        [255, 0, 0, 255],
        [0, 255, 0, 255],
        [0, 0, 255, 255],
        [0, 0, 0, 0],
      ],
      32,
    );
    const decoded = decodeIco(ico);
    expect(decoded && "rgba" in decoded && decoded.rgba.width).toBe(2);
    const png = await iconToPng(ico);
    const topLeft = await pixel(png, 2, 2);
    expect(topLeft.width).toBe(32);
    expect(topLeft.rgba).toEqual([255, 0, 0, 255]);
    expect((await pixel(png, 29, 29)).rgba[3]).toBe(0);
  });

  it("uses the AND mask when a 24-bit icon has no alpha", async () => {
    const ico = makeIco(
      [
        [10, 20, 30, 0],
        [10, 20, 30, 0],
        [10, 20, 30, 0],
        [10, 20, 30, 0],
      ],
      24,
      [0, 1, 0, 0],
    );
    const png = await iconToPng(ico);
    expect((await pixel(png, 2, 2)).rgba).toEqual([10, 20, 30, 255]);
    expect((await pixel(png, 29, 2)).rgba[3]).toBe(0);
  });

  it("unwraps a PNG stored inside an .ico", async () => {
    const inner = await sharp({
      create: { width: 48, height: 48, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const dir = Buffer.alloc(22);
    dir.writeUInt16LE(1, 2);
    dir.writeUInt16LE(1, 4);
    dir[6] = 48;
    dir[7] = 48;
    dir.writeUInt32LE(inner.length, 14);
    dir.writeUInt32LE(22, 18);
    const png = await iconToPng(Buffer.concat([dir, inner]));
    expect((await pixel(png, 16, 16)).rgba).toEqual([1, 2, 3, 255]);
  });

  it("refuses bytes that aren't an image", async () => {
    await expect(iconToPng(Buffer.from("<html>nope</html>"))).rejects.toThrow();
  });

  it("caches hits and misses on disk", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "alfred-favicon-"));
    const png = await iconToPng(
      makeIco(
        [
          [1, 1, 1, 255],
          [1, 1, 1, 255],
          [1, 1, 1, 255],
          [1, 1, 1, 255],
        ],
        32,
      ),
    );
    const find = vi.fn(async (host: string) => (host === "found.example" ? png : undefined));
    expect(await cachedFavicon(dataDir, "found.example", find)).toEqual(png);
    expect(await cachedFavicon(dataDir, "found.example", find)).toEqual(png);
    expect(await cachedFavicon(dataDir, "missing.example", find)).toBeUndefined();
    expect(await cachedFavicon(dataDir, "missing.example", find)).toBeUndefined();
    expect(find).toHaveBeenCalledTimes(2);
  });

  it("serves icons only to a signed-in owner and never for private hosts", async () => {
    const h = await createHarness({ routes: [webRoutes] });
    expect((await h.anonymous("/api/favicon/example.com")).status).toBe(401);
    const local = await h.request("/api/favicon/127.0.0.1");
    expect(local.status).toBe(204);
    const status = await h.request("/api/web/status");
    expect(await status.json()).toMatchObject({ provider: "wikipedia" });
  });
});
