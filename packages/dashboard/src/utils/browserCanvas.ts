import { clamp } from "es-toolkit";

export interface CanvasPoint {
  x: number;
  y: number;
}

/** Map a screen pointer position to canvas pixel coordinates. */
export function getCanvasCoords(
  canvas: HTMLCanvasElement | null,
  e: { clientX: number; clientY: number },
): CanvasPoint {
  if (!canvas) return { x: 0, y: 0 };
  const rect = canvas.getBoundingClientRect();
  if (
    rect.width <= 0 ||
    rect.height <= 0 ||
    canvas.width <= 0 ||
    canvas.height <= 0
  ) {
    return { x: 0, y: 0 };
  }

  const objectFit =
    typeof window !== "undefined" &&
    typeof window.getComputedStyle === "function"
      ? window.getComputedStyle(canvas).objectFit
      : "";

  let contentWidth = rect.width;
  let contentHeight = rect.height;

  if (objectFit === "contain") {
    const scale = Math.min(
      rect.width / canvas.width,
      rect.height / canvas.height,
    );
    contentWidth = canvas.width * scale;
    contentHeight = canvas.height * scale;
  } else if (objectFit === "scale-down") {
    const scale = Math.min(
      1,
      rect.width / canvas.width,
      rect.height / canvas.height,
    );
    contentWidth = canvas.width * scale;
    contentHeight = canvas.height * scale;
  } else if (objectFit === "cover") {
    const scale = Math.max(
      rect.width / canvas.width,
      rect.height / canvas.height,
    );
    contentWidth = canvas.width * scale;
    contentHeight = canvas.height * scale;
  } else if (objectFit === "none") {
    contentWidth = canvas.width;
    contentHeight = canvas.height;
  }

  if (contentWidth <= 0 || contentHeight <= 0) return { x: 0, y: 0 };

  const offsetX = (rect.width - contentWidth) / 2;
  const offsetY = (rect.height - contentHeight) / 2;
  const rawX =
    ((e.clientX - rect.left - offsetX) * canvas.width) / contentWidth;
  const rawY =
    ((e.clientY - rect.top - offsetY) * canvas.height) / contentHeight;

  return {
    x: clamp(Math.round(rawX), 0, canvas.width),
    y: clamp(Math.round(rawY), 0, canvas.height),
  };
}

/** Paint a JPEG base64 frame onto a canvas (WebSocket stream). */
export function paintBase64JpegToCanvas(
  canvas: HTMLCanvasElement | null,
  base64Data: string,
): void {
  if (!canvas) return;
  const img = new Image();
  img.onload = () => {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (canvas.width !== img.width || canvas.height !== img.height) {
      canvas.width = img.width;
      canvas.height = img.height;
    }
    ctx.imageSmoothingEnabled = true;
    if ("imageSmoothingQuality" in ctx) {
      ctx.imageSmoothingQuality = "high";
    }
    ctx.drawImage(img, 0, 0);
  };
  img.src = `data:image/jpeg;base64,${base64Data}`;
}

/** Paint a screenshot blob onto a canvas (HTTP polling). */
export async function paintBlobToCanvas(
  canvas: HTMLCanvasElement | null,
  blob: Blob,
): Promise<boolean> {
  if (!canvas) return false;
  const bitmap = await createImageBitmap(blob);
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  bitmap.close();
  return true;
}

export function clearCanvas(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
}
