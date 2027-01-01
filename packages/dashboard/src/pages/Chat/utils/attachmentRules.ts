import type { ResolvedModel } from "@/api/types";
import { inferInputModalities } from "@/pages/Settings/Models/wizardModelMeta";
import { isProbablyText } from "../../Agent/Workspace/utils/fileKind";
import type {
  ChatAttachment,
  ChatAttachmentDeliveryMode,
} from "../hooks/sseHelpers";

export const MAX_ATTACHMENTS_PER_MESSAGE = 20;
export const MAX_INLINE_PAYLOAD_BYTES = 20 * 1024 * 1024;
export const IMAGE_MAX_DIMENSION = 2000;
export const IMAGE_MAX_INLINE_BYTES = Math.floor(3.75 * 1024 * 1024);
export const TEXT_INLINE_MAX_BYTES = 256 * 1024;
export const LONG_TEXT_PASTE_THRESHOLD = 10_000;

export const VISION_SUPPORTED_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

const INLINE_TEXT_MIMES = new Set([
  "application/json",
  "application/jsonl",
  "application/x-ndjson",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
  "application/toml",
  "application/sql",
  "application/graphql",
  "application/javascript",
  "application/x-javascript",
  "application/typescript",
  "application/x-sh",
  "application/x-shellscript",
  "application/x-python",
  "application/x-httpd-php",
]);

const utf8Encoder =
  typeof TextEncoder !== "undefined" ? new TextEncoder() : null;

export function utf8ByteLength(text: string): number {
  if (utf8Encoder) return utf8Encoder.encode(text).byteLength;
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

export function middleTruncateFilename(
  filename: string,
  maxLength = 26,
): string {
  const name = (filename || "").trim();
  if (name.length <= maxLength || maxLength < 8) return name;
  const dot = name.lastIndexOf(".");
  const hasExt = dot > 0 && dot < name.length - 1 && name.length - dot <= 10;
  if (hasExt) {
    const ext = name.slice(dot);
    const stem = name.slice(0, dot);
    const budget = maxLength - ext.length - 1;
    if (budget >= 4) {
      const head = Math.ceil(budget * 0.6);
      const tail = budget - head;
      return `${stem.slice(0, head)}…${tail > 0 ? stem.slice(-tail) : ""}${ext}`;
    }
  }
  const head = Math.ceil((maxLength - 1) * 0.6);
  const tail = maxLength - 1 - head;
  return `${name.slice(0, head)}…${tail > 0 ? name.slice(-tail) : ""}`;
}

export function formatAttachmentSize(bytes?: number): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) {
    return "";
  }
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

export function isSvgFile(filename?: string, mediaType?: string): boolean {
  const mime = (mediaType || "").split(";", 1)[0].trim().toLowerCase();
  if (mime === "image/svg+xml") return true;
  const cleanName = (filename || "").split("?")[0].trim().toLowerCase();
  return cleanName.endsWith(".svg");
}

export function isRasterVisionMime(mediaType?: string): boolean {
  const mime = (mediaType || "").split(";", 1)[0].trim().toLowerCase();
  return VISION_SUPPORTED_MIMES.has(mime);
}

export function isTextInlineCandidate(
  filename?: string,
  mediaType?: string,
): boolean {
  const mime = (mediaType || "").split(";", 1)[0].trim().toLowerCase();
  if (mime.startsWith("text/")) return true;
  if (INLINE_TEXT_MIMES.has(mime)) return true;
  if (filename) return isProbablyText(filename.split("?")[0] || filename);
  return false;
}

/**
 * Parse a GIF87a/GIF89a byte stream and return true when it contains at least
 * two Image Descriptor (0x2C) frames.
 */
export function isAnimatedGifBuffer(buffer: ArrayBuffer): boolean {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 13) return false;
  const header = String.fromCharCode(
    bytes[0],
    bytes[1],
    bytes[2],
    bytes[3],
    bytes[4],
    bytes[5],
  );
  if (header !== "GIF87a" && header !== "GIF89a") return false;

  let offset = 10;
  const packed = bytes[offset++];
  offset += 2; // background color index, pixel aspect ratio
  if (packed & 0x80) {
    const gctSize = 3 * (1 << ((packed & 0x07) + 1));
    offset += gctSize;
  }

  let frameCount = 0;
  while (offset < bytes.length) {
    const blockId = bytes[offset++];
    if (blockId === 0x3b) break; // trailer
    if (blockId === 0x2c) {
      // Image Descriptor
      frameCount += 1;
      if (frameCount >= 2) return true;
      if (offset + 9 > bytes.length) return false;
      const imgPacked = bytes[offset + 8];
      offset += 9;
      if (imgPacked & 0x80) {
        offset += 3 * (1 << ((imgPacked & 0x07) + 1));
      }
      if (offset >= bytes.length) return false;
      offset += 1; // LZW minimum code size
      while (offset < bytes.length) {
        const subLen = bytes[offset++];
        if (subLen === 0) break;
        offset += subLen;
      }
    } else if (blockId === 0x21) {
      // Extension block
      if (offset >= bytes.length) return false;
      offset += 1; // extension label
      while (offset < bytes.length) {
        const subLen = bytes[offset++];
        if (subLen === 0) break;
        offset += subLen;
      }
    } else {
      return false;
    }
  }
  return false;
}

export interface ProcessedImageResult {
  file: File;
  width?: number;
  height?: number;
  resizedTo?: { width: number; height: number };
  isAnimatedGif: boolean;
  error?: "too_large_after_resize" | "unreadable";
}

function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsArrayBuffer(file);
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== "function") {
      resolve(null);
      return;
    }
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

async function decodeImageDimensions(file: File): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
} | null> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file);
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
      cleanup: () => {
        if (typeof bitmap.close === "function") bitmap.close();
      },
    };
  }
  if (
    typeof Image === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    return null;
  }
  const objectUrl = URL.createObjectURL(file);
  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("decode failed"));
      img.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export async function processImageForAttachment(
  file: File,
): Promise<ProcessedImageResult> {
  const mime = (file.type || "").split(";", 1)[0].trim().toLowerCase();
  const isGif =
    mime === "image/gif" || file.name.toLowerCase().endsWith(".gif");

  if (isGif) {
    try {
      const buf = await readFileAsArrayBuffer(file);
      if (isAnimatedGifBuffer(buf)) {
        return { file, isAnimatedGif: true };
      }
    } catch {
      return { file, isAnimatedGif: false, error: "unreadable" };
    }
  }

  // Test/non-canvas fallback: keep file as-is unless strictly over inline limit.
  if (typeof document === "undefined") {
    return {
      file,
      isAnimatedGif: false,
      ...(file.size > IMAGE_MAX_INLINE_BYTES
        ? { error: "too_large_after_resize" as const }
        : {}),
    };
  }

  const probeCanvas = document.createElement("canvas");
  let probeCtx: CanvasRenderingContext2D | null = null;
  try {
    probeCtx = probeCanvas.getContext("2d");
  } catch {
    probeCtx = null;
  }
  if (!probeCtx) {
    return {
      file,
      isAnimatedGif: false,
      ...(file.size > IMAGE_MAX_INLINE_BYTES
        ? { error: "too_large_after_resize" as const }
        : {}),
    };
  }

  let decoded: Awaited<ReturnType<typeof decodeImageDimensions>>;
  try {
    decoded = await decodeImageDimensions(file);
  } catch {
    return { file, isAnimatedGif: false, error: "unreadable" };
  }
  if (!decoded || decoded.width <= 0 || decoded.height <= 0) {
    decoded?.cleanup();
    return { file, isAnimatedGif: false, error: "unreadable" };
  }

  try {
    const { width, height } = decoded;
    const needsResize =
      width > IMAGE_MAX_DIMENSION ||
      height > IMAGE_MAX_DIMENSION ||
      file.size > IMAGE_MAX_INLINE_BYTES;
    if (!needsResize) {
      return { file, width, height, isAnimatedGif: false };
    }

    const baseScale = Math.min(
      1,
      IMAGE_MAX_DIMENSION / Math.max(width, height),
    );
    const scaleSteps = [1, 0.85, 0.7, 0.55];
    const qualitySteps = [0.9, 0.82, 0.72, 0.6];
    const prefersPng = mime === "image/png" || mime === "image/webp";

    for (const step of scaleSteps) {
      const targetW = Math.max(1, Math.round(width * baseScale * step));
      const targetH = Math.max(1, Math.round(height * baseScale * step));
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      decoded.draw(ctx, targetW, targetH);

      if (prefersPng && step === 1) {
        const pngBlob = await canvasToBlob(canvas, "image/png");
        if (pngBlob && pngBlob.size <= IMAGE_MAX_INLINE_BYTES) {
          const outFile = new File([pngBlob], file.name, {
            type: "image/png",
          });
          return {
            file: outFile,
            width,
            height,
            resizedTo: { width: targetW, height: targetH },
            isAnimatedGif: false,
          };
        }
      }

      const targetMime = mime === "image/webp" ? "image/webp" : "image/jpeg";
      const targetExt = targetMime === "image/webp" ? ".webp" : ".jpg";
      const outName = file.name.replace(/\.[^.]+$/, "") + targetExt;

      for (const quality of qualitySteps) {
        const blob = await canvasToBlob(canvas, targetMime, quality);
        if (blob && blob.size <= IMAGE_MAX_INLINE_BYTES) {
          const outFile = new File([blob], outName, { type: targetMime });
          return {
            file: outFile,
            width,
            height,
            resizedTo: { width: targetW, height: targetH },
            isAnimatedGif: false,
          };
        }
      }
    }

    return {
      file,
      width,
      height,
      isAnimatedGif: false,
      error: "too_large_after_resize",
    };
  } finally {
    decoded.cleanup();
  }
}

export function modelSupportsVision(
  model: ResolvedModel | null | undefined,
): boolean {
  if (!model) return true;
  if (Array.isArray(model.input) && model.input.length > 0) {
    return model.input.some((m) => m.trim().toLowerCase() === "image");
  }
  return inferInputModalities(model.model, model.input).includes("image");
}

export function resolveAttachmentDelivery(
  attachment: ChatAttachment,
  options: { visionSupported: boolean; agentOrModelLabel?: string },
): { deliveryMode: ChatAttachmentDeliveryMode; warningMessage?: string } {
  const { visionSupported, agentOrModelLabel } = options;

  if (attachment.kind === "folder") {
    return { deliveryMode: "folder_link" };
  }
  if (attachment.kind === "pasted_text") {
    const byteSize =
      attachment.size ?? utf8ByteLength(attachment.pastedText ?? "");
    if (byteSize <= TEXT_INLINE_MAX_BYTES) {
      return { deliveryMode: "appended_text" };
    }
    return { deliveryMode: "file_link" };
  }
  if (attachment.kind === "image") {
    if (attachment.isAnimatedGif) {
      return { deliveryMode: "file_link" };
    }
    if (!visionSupported) {
      const label = agentOrModelLabel?.trim() || "当前模型";
      return {
        deliveryMode: "image_fallback_file",
        warningMessage: `${label} 不接受图片，会收到文件链接，可用它自己的工具打开`,
      };
    }
    return { deliveryMode: "image" };
  }
  if (
    attachment.kind === "file" &&
    attachment.inlineContent !== undefined &&
    (attachment.size ?? utf8ByteLength(attachment.inlineContent)) <=
      TEXT_INLINE_MAX_BYTES
  ) {
    return { deliveryMode: "inline_text" };
  }
  return { deliveryMode: "file_link" };
}

export function estimateInlinePayloadBytes(
  text: string,
  attachments: ChatAttachment[],
  visionSupported: boolean,
): number {
  let total = utf8ByteLength(text);
  for (const att of attachments) {
    if (att.status === "error") continue;
    if (att.kind === "folder") continue;
    if (att.isAnimatedGif) continue;
    if (att.kind === "pasted_text") {
      const size = att.size ?? utf8ByteLength(att.pastedText ?? "");
      if (size <= TEXT_INLINE_MAX_BYTES) {
        total += size;
      }
      continue;
    }
    if (att.kind === "image") {
      if (!visionSupported || att.deliveryMode === "image_fallback_file") {
        continue;
      }
      const rawBytes = att.size ?? 0;
      total += Math.ceil((rawBytes * 4) / 3);
      continue;
    }
    if (att.inlineContent !== undefined) {
      const size = att.size ?? utf8ByteLength(att.inlineContent);
      if (size <= TEXT_INLINE_MAX_BYTES) {
        total += size;
      }
    }
  }
  return total;
}

export function nextSequentialName(
  existing: ChatAttachment[],
  basePrefix: string,
  ext = "",
): string {
  const used = new Set<number>();
  const escaped = basePrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedExt = ext.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^${escaped} (\\d+)${escapedExt}$`);
  for (const item of existing) {
    const match = (item.filename || "").match(re);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > 0) used.add(n);
    }
  }
  let next = 1;
  while (used.has(next)) next += 1;
  return `${basePrefix} ${next}${ext}`;
}

export function buildFolderTreeSummary(
  folderName: string,
  relativePaths: string[],
  maxEntries = 200,
): string {
  const cleanRoot = (folderName || "folder").replace(/\/+$/, "");
  const sorted = [...new Set(relativePaths)]
    .map((p) => p.replace(/\\/g, "/").replace(/^\/+/, ""))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
  const shown = sorted.slice(0, maxEntries);
  const lines = [`${cleanRoot}/`];
  for (const rel of shown) {
    lines.push(`  ${rel}`);
  }
  if (sorted.length > shown.length) {
    lines.push(`  … (${sorted.length - shown.length} more entries)`);
  }
  return lines.join("\n");
}

export type ClipboardPasteClassification =
  | { kind: "files"; files: File[] }
  | { kind: "images"; files: File[] }
  | { kind: "long_text"; text: string }
  | { kind: "text" };

function extractClipboardFiles(clipboardData: DataTransfer): File[] {
  const out: File[] = [];
  const items = clipboardData.items;
  if (items && items.length > 0) {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item || item.kind !== "file") continue;
      const file =
        typeof item.getAsFile === "function" ? item.getAsFile() : null;
      if (file) out.push(file);
    }
  }
  if (
    out.length === 0 &&
    clipboardData.files &&
    clipboardData.files.length > 0
  ) {
    out.push(...Array.from(clipboardData.files));
  }
  return out;
}

export function classifyClipboardPaste(
  clipboardData: DataTransfer | null | undefined,
): ClipboardPasteClassification {
  if (!clipboardData) return { kind: "text" };

  const files = extractClipboardFiles(clipboardData);
  const plain =
    typeof clipboardData.getData === "function"
      ? clipboardData.getData("text/plain")
      : "";
  const html =
    typeof clipboardData.getData === "function"
      ? clipboardData.getData("text/html")
      : "";
  const uriList =
    typeof clipboardData.getData === "function"
      ? clipboardData.getData("text/uri-list")
      : "";

  if (files.length > 0) {
    const hasNonImageFile = files.some((f) => {
      const mime = (f.type || "").toLowerCase();
      return !mime.startsWith("image/");
    });
    const plainMatchesFile =
      Boolean(plain.trim()) &&
      files.some((f) => {
        const name = (f.name || "").trim();
        return (
          Boolean(name) &&
          plain
            .trim()
            .split(/\r?\n/)
            .every(
              (l) =>
                l.trim() === name ||
                l.trim().endsWith(`/${name}`) ||
                l.trim().endsWith(`\\${name}`),
            )
        );
      });

    // Priority 1: file manager copied files/folders (ignore icon thumbnails & path text).
    if (hasNonImageFile || Boolean(uriList.trim()) || plainMatchesFile) {
      return { kind: "files", files };
    }

    // Priority 2: spreadsheet / tabular or multiline text carrying a preview image.
    const looksTabularOrMultiline =
      plain.includes("\t") || plain.includes("\n") || /<table[\s>]/i.test(html);
    if (looksTabularOrMultiline && plain.length > 0) {
      if (plain.length > LONG_TEXT_PASTE_THRESHOLD) {
        return { kind: "long_text", text: plain };
      }
      return { kind: "text" };
    }

    // Priority 3: pure image paste.
    return { kind: "images", files };
  }

  // Priority 4: super-long plain text paste (> 10,000 chars).
  if (plain.length > LONG_TEXT_PASTE_THRESHOLD) {
    return { kind: "long_text", text: plain };
  }
  return { kind: "text" };
}
