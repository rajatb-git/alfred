import sharp from "sharp";

/** The longest side Alfred sends to vision models; larger images only cost time. */
export const MAX_IMAGE_SIDE = 1568;

export type PreparedImage = { data: Buffer; mime: "image/jpeg" | "image/png" };

/** Rotates, shrinks to MAX_IMAGE_SIDE and re-encodes an image for a vision model. */
export async function prepareImage(buf: Buffer): Promise<PreparedImage> {
  const image = sharp(buf, { failOn: "none", animated: false }).rotate();
  const meta = await image.metadata();
  const resized = image.resize({
    width: MAX_IMAGE_SIDE,
    height: MAX_IMAGE_SIDE,
    fit: "inside",
    withoutEnlargement: true,
  });
  if (meta.hasAlpha) {
    return { data: await resized.png({ compressionLevel: 8 }).toBuffer(), mime: "image/png" };
  }
  return {
    data: await resized.jpeg({ quality: 85, mozjpeg: true }).toBuffer(),
    mime: "image/jpeg",
  };
}

/** A small square-ish thumbnail for attachment chips. */
export async function thumbnail(buf: Buffer, size = 320): Promise<Buffer> {
  return sharp(buf, { failOn: "none", animated: false })
    .rotate()
    .resize({ width: size, height: size, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 78 })
    .toBuffer();
}

export async function imageSize(buf: Buffer): Promise<{ width?: number; height?: number }> {
  const meta = await sharp(buf, { failOn: "none" }).metadata();
  return { width: meta.width, height: meta.height };
}
