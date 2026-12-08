import type { LogoSlot } from "../../../api/modules/branding";

export const maxLogoBytes = 2 * 1024 * 1024;
// Both built-in logo_horizontal_*.png files use this canvas.
const wordmarkSize = { width: 753, height: 289 } as const;

export interface LogoSource {
  file: File;
  width: number;
  height: number;
}

export interface Crop {
  readonly ratio: number;
  zoom: number;
  x: number;
  y: number;
}

export interface LogoDraft {
  source: LogoSource;
  crop: Crop;
  file: File;
}

type Size = Pick<LogoSource, "width" | "height">;

export const minZoom = 0.1;
export const maxZoom = 4;

export function initialCrop(slot: LogoSlot): Crop {
  return {
    ratio: slot === "mark" ? 1 : wordmarkSize.width / wordmarkSize.height,
    zoom: 1,
    x: 0,
    y: 0,
  };
}

// All distances are relative to frame height, so resizing the dialog preserves framing.
export function placement(source: Size, crop: Crop) {
  const { ratio, zoom, x, y } = crop;
  const scale = Math.min(ratio / source.width, 1 / source.height) * zoom;
  const width = source.width * scale;
  const height = source.height * scale;
  const dx = Math.abs(ratio - width) / 2;
  const dy = Math.abs(1 - height) / 2;
  const offsetX = Math.max(-dx, Math.min(dx, x));
  const offsetY = Math.max(-dy, Math.min(dy, y));
  return {
    width,
    height,
    scale,
    offsetX,
    offsetY,
    left: (ratio - width) / 2 + offsetX,
    top: (1 - height) / 2 + offsetY,
  };
}

export interface Point {
  x: number;
  y: number;
}

// Keep the same image point under the cursor or pinch midpoint, even at zoom limits.
export function transformCrop(
  source: Size,
  crop: Crop,
  zoom: number,
  from: Point = { x: 0, y: 0 },
  to: Point = from,
): Crop {
  const next = Math.min(maxZoom, Math.max(minZoom, zoom));
  const factor = next / crop.zoom;
  const box = placement(source, crop);
  return {
    ...crop,
    zoom: next,
    x: to.x + (box.offsetX - from.x) * factor,
    y: to.y + (box.offsetY - from.y) * factor,
  };
}

// Check the container before canvas conversion can silently flatten APNG or animated WebP.
export function isStaticLogo(data: DataView) {
  const tag = (offset: number) => data.getUint32(offset);
  if (data.byteLength < 12) return false;
  if (data.getUint16(0) === 0xffd8) return true;
  if (tag(0) === 0x89504e47 && tag(4) === 0x0d0a1a0a) {
    for (let i = 8; i + 12 <= data.byteLength; i += 12 + tag(i)) {
      if (tag(i + 4) === 0x6163544c) return false; // acTL
      if (tag(i + 4) === 0x49444154) return true; // IDAT
    }
  }
  if (tag(0) === 0x52494646 && tag(8) === 0x57454250) {
    // The animation flag is bit 1 in the WebP extended header (VP8X).
    return (
      data.byteLength > 20 &&
      (tag(12) !== 0x56503858 || !(data.getUint8(20) & 2))
    );
  }
  return false;
}

function hasPixels(context: CanvasRenderingContext2D) {
  const { width, height } = context.canvas;
  return new Uint32Array(
    context.getImageData(0, 0, width, height).data.buffer,
  ).some(Boolean);
}

export async function readLogo(file: File) {
  if (!isStaticLogo(new DataView(await file.arrayBuffer())))
    throw new Error("Invalid logo");
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height) throw new Error("Empty image");
    if (Math.max(width, height) > 4096) return { width, height, file };
    // Check transparency without allocating an additional full-size RGBA buffer.
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.min(height, 128);
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    for (let y = 0; y < height; y += canvas.height) {
      context.drawImage(image, 0, -y);
      if (hasPixels(context)) return { width, height, file };
    }
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function outputSize(source: Size, crop: Crop) {
  if (crop.ratio !== 1) return wordmarkSize;
  const { scale } = placement(source, crop);
  const side = Math.max(1, Math.min(Math.round(1 / scale), 1024));
  return { width: side, height: side };
}

export async function exportLogo(image: HTMLImageElement, draft: LogoDraft) {
  await image.decode();
  const { source, crop } = draft;
  const canvas = document.createElement("canvas");
  const size = outputSize(source, crop);
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d")!;
  const draw = () => {
    const h = canvas.height;
    const box = placement(source, crop);
    context.imageSmoothingQuality = "high";
    context.drawImage(
      image,
      box.left * h,
      box.top * h,
      box.width * h,
      box.height * h,
    );
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) =>
          blob ? resolve(blob) : reject(new Error("PNG encoding failed")),
        "image/png",
      );
    });
  };
  let blob = await draw();
  // A noisy JPEG can expand beyond the 2 MiB upload limit when exported as PNG.
  if (blob.size > maxLogoBytes) {
    canvas.width = Math.floor(size.width * 0.65);
    canvas.height = Math.floor(size.height * 0.65);
    blob = await draw();
  }
  if (!hasPixels(context)) return null;
  return new File([blob], "logo.png", { type: "image/png" });
}
