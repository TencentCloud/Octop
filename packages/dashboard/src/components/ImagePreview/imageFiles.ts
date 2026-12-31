import { saveBlobAsFile } from "@/utils/saveBlobAsFile";
import { asImageBlob } from "@/utils/toolMediaBlocks";

export async function readPreviewImage(src: string, filename?: string) {
  const response = await fetch(src);
  if (!response.ok) throw new Error("Could not load image data");
  return asImageBlob(await response.blob(), filename);
}

async function renderPng(image: HTMLImageElement): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) return Promise.reject(new Error("Canvas unavailable"));
  context.drawImage(image, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode PNG"));
    }, "image/png");
  });
}

export async function copyImage(
  image: HTMLImageElement,
  getBlob: () => Promise<Blob>,
) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    throw new Error("Image clipboard unavailable");
  }
  const png = renderPng(image).catch(async () => {
    const blob = await getBlob();
    if (blob.type === "image/png") return blob;
    const url = URL.createObjectURL(blob);
    try {
      const decoded = new Image();
      decoded.src = url;
      await decoded.decode();
      return await renderPng(decoded);
    } finally {
      URL.revokeObjectURL(url);
    }
  });
  // Start the clipboard write while the click still has user activation.
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

type SavePicker = (options: {
  suggestedName: string;
}) => Promise<{ createWritable: () => Promise<FileSystemWritableFileStream> }>;

export async function saveImage(name: string, getBlob: () => Promise<Blob>) {
  const filename = name.replace(/[\\/:*?"<>|]/g, "_").trim() || "image";
  const picker = (window as Window & { showSaveFilePicker?: SavePicker })
    .showSaveFilePicker;
  if (picker) {
    const handle = await picker
      .call(window, { suggestedName: filename })
      .catch((error: unknown) => {
        // Embedded renderers may expose the API without allowing a native picker.
        if (error instanceof DOMException && error.name === "SecurityError")
          return null;
        throw error;
      });
    if (handle) {
      const blob = await getBlob();
      const writer = await handle.createWritable();
      try {
        await writer.write(blob);
        await writer.close();
      } catch (error) {
        await writer.abort().catch(() => undefined);
        throw error;
      }
      return;
    }
  }
  await saveBlobAsFile(await getBlob(), filename);
}

export function previewImageFilename(src: string, filename?: string): string {
  if (filename) return filename;
  if (!src.startsWith("data:") && !src.startsWith("blob:")) {
    try {
      const url = new URL(src, window.location.href);
      const path = url.searchParams.get("path") || url.pathname;
      const basename = path.split("/").pop();
      if (
        basename &&
        /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(basename)
      ) {
        return decodeURIComponent(basename);
      }
    } catch {
      // Use the fallback name for malformed URLs.
    }
  }
  const mime = /^data:image\/([\w+-]+)/.exec(src)?.[1];
  return mime ? `image.${mime === "svg+xml" ? "svg" : mime}` : "image";
}
