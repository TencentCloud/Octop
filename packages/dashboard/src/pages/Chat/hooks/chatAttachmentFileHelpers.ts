import { nextSequentialName } from "../utils/attachmentRules";
import type { ChatAttachment } from "./sseHelpers";

export function makeAttachmentId(): string {
  return `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

export function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsText(file);
  });
}

export function safeCreateObjectUrl(file: File): string | undefined {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return undefined;
  }
  try {
    return URL.createObjectURL(file);
  } catch {
    return undefined;
  }
}

export function safeRevokeObjectUrl(url?: string): void {
  if (
    !url ||
    !url.startsWith("blob:") ||
    typeof URL === "undefined" ||
    typeof URL.revokeObjectURL !== "function"
  ) {
    return;
  }
  try {
    URL.revokeObjectURL(url);
  } catch {
    // ignore
  }
}

export function renamePastedImage(
  file: File,
  existing: ChatAttachment[],
): File {
  const rawName = (file.name || "").trim();
  const isGeneric =
    !rawName ||
    /^image\.(png|jpe?g|gif|webp|bmp)$/i.test(rawName) ||
    /^clipboard/i.test(rawName) ||
    /^pasted/i.test(rawName);
  if (!isGeneric) return file;
  const dot = rawName.lastIndexOf(".");
  const ext =
    dot > 0
      ? rawName.slice(dot).toLowerCase()
      : file.type === "image/jpeg"
        ? ".jpg"
        : file.type === "image/webp"
          ? ".webp"
          : file.type === "image/gif"
            ? ".gif"
            : ".png";
  const nextName = nextSequentialName(existing, "图片", ext);
  return new File([file], nextName, { type: file.type || "image/png" });
}
