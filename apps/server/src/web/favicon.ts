import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseHTML } from "linkedom";
import sharp from "sharp";
import { safeFetch } from "./http";

export const FAVICON_SIZE = 32;
const HIT_TTL_MS = 7 * 24 * 3600 * 1000;
const MISS_TTL_MS = 24 * 3600 * 1000;
const MAX_ICON_BYTES = 300 * 1024;
const HOST_PATTERN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** A lowercase public-looking hostname, or undefined. IP literals and single labels are refused. */
export function normaliseHost(raw: string): string | undefined {
  const host = raw
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  return HOST_PATTERN.test(host) ? host : undefined;
}

type IconLink = { href: string; score: number };

/** Icon links a page declares, best first: touch icons and large PNG/SVG icons beat .ico files. */
export function iconLinks(html: string, pageUrl: string): string[] {
  const { document } = parseHTML(html);
  const found: IconLink[] = [];
  for (const link of document.querySelectorAll("link[rel][href]")) {
    const rel = (link.getAttribute("rel") ?? "").toLowerCase().split(/\s+/);
    const href = link.getAttribute("href") ?? "";
    if (!href || href.startsWith("data:")) continue;
    const touch = rel.includes("apple-touch-icon") || rel.includes("apple-touch-icon-precomposed");
    if (!touch && !rel.includes("icon")) continue;
    const type = (link.getAttribute("type") ?? "").toLowerCase();
    const sizes = (link.getAttribute("sizes") ?? "")
      .split(/\s+/)
      .map((s) => Number.parseInt(s, 10))
      .filter((n) => Number.isFinite(n));
    const largest = sizes.length ? Math.max(...sizes) : 0;
    let score = touch ? 4 : 1;
    if (type.includes("svg") || href.endsWith(".svg")) score += 2;
    else if (type.includes("png") || href.endsWith(".png")) score += 1;
    if (largest >= FAVICON_SIZE) score += 1;
    if (largest && largest < FAVICON_SIZE) score -= 1;
    if (href.endsWith(".ico")) score -= 0.5;
    try {
      found.push({ href: new URL(href, pageUrl).toString(), score });
    } catch {
      // An unparseable href is skipped.
    }
  }
  return [...new Set(found.sort((a, b) => b.score - a.score).map((l) => l.href))];
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

type Rgba = { data: Buffer; width: number; height: number };

/** Decodes a DIB (the bitmap form inside .ico files) to RGBA. Handles 1, 4, 8, 24 and 32 bits. */
function decodeDib(dib: Buffer): Rgba | null {
  if (dib.length < 40) return null;
  const headerSize = dib.readUInt32LE(0);
  const width = dib.readInt32LE(4);
  const height = Math.abs(dib.readInt32LE(8)) / 2;
  const bpp = dib.readUInt16LE(14);
  const compression = dib.readUInt32LE(16);
  if (compression !== 0 || width <= 0 || height <= 0 || width > 256 || height > 256) return null;
  if (![1, 4, 8, 24, 32].includes(bpp)) return null;
  const paletteCount = bpp <= 8 ? dib.readUInt32LE(32) || 1 << bpp : 0;
  const paletteStart = headerSize;
  const pixelStart = paletteStart + paletteCount * 4;
  const rowBytes = Math.ceil((width * bpp) / 32) * 4;
  const maskRowBytes = Math.ceil(width / 32) * 4;
  const maskStart = pixelStart + rowBytes * height;
  if (pixelStart + rowBytes * height > dib.length) return null;
  const hasMask = maskStart + maskRowBytes * height <= dib.length;
  const out = Buffer.alloc(width * height * 4);
  let anyAlpha = false;
  for (let y = 0; y < height; y++) {
    const row = pixelStart + (height - 1 - y) * rowBytes;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      let b = 0;
      let g = 0;
      let r = 0;
      let a = 255;
      if (bpp === 32) {
        b = dib[row + x * 4]!;
        g = dib[row + x * 4 + 1]!;
        r = dib[row + x * 4 + 2]!;
        a = dib[row + x * 4 + 3]!;
        if (a) anyAlpha = true;
      } else if (bpp === 24) {
        b = dib[row + x * 3]!;
        g = dib[row + x * 3 + 1]!;
        r = dib[row + x * 3 + 2]!;
      } else {
        const bit = x * bpp;
        const byte = dib[row + (bit >> 3)]!;
        const index = (byte >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1);
        const p = paletteStart + index * 4;
        b = dib[p] ?? 0;
        g = dib[p + 1] ?? 0;
        r = dib[p + 2] ?? 0;
      }
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = a;
    }
  }
  // Icons without real alpha use the AND mask: a set bit means transparent.
  if (!(bpp === 32 && anyAlpha) && hasMask) {
    for (let y = 0; y < height; y++) {
      const row = maskStart + (height - 1 - y) * maskRowBytes;
      for (let x = 0; x < width; x++) {
        const transparent = (dib[row + (x >> 3)]! >> (7 - (x & 7))) & 1;
        out[(y * width + x) * 4 + 3] = transparent ? 0 : 255;
      }
    }
  }
  return { data: out, width, height };
}

/** The largest image in an .ico file, as PNG bytes or decoded RGBA. */
export function decodeIco(buf: Buffer): { png: Buffer } | { rgba: Rgba } | null {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return null;
  const count = buf.readUInt16LE(4);
  let best: { size: number; offset: number; length: number } | undefined;
  for (let i = 0; i < count; i++) {
    const e = 6 + i * 16;
    if (e + 16 > buf.length) break;
    const size = buf[e] || 256;
    const length = buf.readUInt32LE(e + 8);
    const offset = buf.readUInt32LE(e + 12);
    if (offset + length > buf.length) continue;
    if (!best || size > best.size) best = { size, offset, length };
  }
  if (!best) return null;
  const image = buf.subarray(best.offset, best.offset + best.length);
  if (image.subarray(0, 4).equals(PNG_SIGNATURE)) return { png: image };
  const rgba = decodeDib(image);
  return rgba ? { rgba } : null;
}

/** Any icon format Alfred understands, scaled to a square PNG. Throws when it isn't an image. */
export async function iconToPng(buf: Buffer): Promise<Buffer> {
  const ico = decodeIco(buf);
  const input =
    ico && "rgba" in ico
      ? sharp(ico.rgba.data, {
          raw: { width: ico.rgba.width, height: ico.rgba.height, channels: 4 },
        })
      : sharp(ico && "png" in ico ? ico.png : buf, {
          failOn: "error",
          animated: false,
          limitInputPixels: 4096 * 4096,
        });
  const width = ico && "rgba" in ico ? ico.rgba.width : ((await input.metadata()).width ?? 0);
  return input
    .resize(FAVICON_SIZE, FAVICON_SIZE, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
      // Small icons are pixel art: enlarging them smoothly only blurs them.
      kernel: width && width < FAVICON_SIZE ? "nearest" : "lanczos3",
    })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function fetchIcon(url: string): Promise<Buffer | undefined> {
  try {
    const res = await safeFetch(url, {
      maxBytes: MAX_ICON_BYTES,
      timeoutMs: 5000,
      headers: { accept: "image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5" },
    });
    if (res.status !== 200 || res.truncated || !res.body.length) return undefined;
    if (res.contentType.startsWith("text/html")) return undefined;
    return await iconToPng(res.body);
  } catch {
    return undefined;
  }
}

/** Finds a site's icon: the icons its home page declares, then /favicon.ico. */
export async function findFavicon(host: string): Promise<Buffer | undefined> {
  const home = `https://${host}/`;
  let candidates: string[] = [];
  try {
    const page = await safeFetch(home, { maxBytes: 512 * 1024, timeoutMs: 6000 });
    if (page.status < 400 && page.contentType.includes("html")) {
      candidates = iconLinks(page.body.toString("utf8"), page.url);
    }
  } catch {
    // The home page couldn't be read; /favicon.ico may still work.
  }
  const ico = new URL("/favicon.ico", home).toString();
  if (!candidates.includes(ico)) candidates.push(ico);
  for (const url of candidates.slice(0, 4)) {
    const png = await fetchIcon(url);
    if (png) return png;
  }
  return undefined;
}

const inFlight = new Map<string, Promise<Buffer | undefined>>();

async function freshFile(file: string, ttl: number): Promise<boolean> {
  try {
    return Date.now() - (await stat(file)).mtimeMs < ttl;
  } catch {
    return false;
  }
}

/** The cached icon for a host, fetching it at most once a week (misses are retried daily). */
export async function cachedFavicon(
  dataDir: string,
  host: string,
  find: (host: string) => Promise<Buffer | undefined> = findFavicon,
): Promise<Buffer | undefined> {
  const dir = path.join(dataDir, "favicons");
  const hit = path.join(dir, `${host}.png`);
  const miss = path.join(dir, `${host}.none`);
  if (await freshFile(hit, HIT_TTL_MS)) return readFile(hit);
  if (await freshFile(miss, MISS_TTL_MS)) return undefined;
  const pending = inFlight.get(host);
  if (pending) return pending;
  const job = (async () => {
    const png = await find(host);
    await mkdir(dir, { recursive: true });
    if (png) await writeFile(hit, png);
    else await writeFile(miss, "");
    return png;
  })().finally(() => inFlight.delete(host));
  inFlight.set(host, job);
  return job;
}
