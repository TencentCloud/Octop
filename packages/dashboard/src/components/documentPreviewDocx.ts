import type { DocKind } from "../utils/docKind";

/** Office binaries with no in-browser renderer (legacy ``.ppt`` / ``.doc``). */
export function isDownloadOnlyKind(kind: DocKind): boolean {
  return kind === "ppt" || kind === "doc";
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

/** docx-preview options; the narrow-layout CSS targets the DOM they produce. */
export const DOCX_RENDER_OPTIONS = {
  className: "docx-doc",
  inWrapper: true,
  breakPages: true,
  ignoreWidth: false,
  ignoreHeight: false,
  useBase64URL: true,
};

/** Absolute lengths beyond this (≈ 27″) are treated as corrupt DOCX metrics. */
const DOCX_MAX_LENGTH_PT = 2000;

const DOCX_ABSURD_LENGTH_RE =
  /(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)(pt|px|in|cm|mm)\b/gi;

function cssLengthToPt(value: number, unit: string): number | null {
  switch (unit.toLowerCase()) {
    case "pt":
      return value;
    case "px":
      return value * 0.75;
    case "in":
      return value * 72;
    case "cm":
      return value * 28.3465;
    case "mm":
      return value * 2.83465;
    default:
      return null;
  }
}

/**
 * Clamp absurd absolute lengths in an inline ``style`` attribute.
 */
export function clampAbsurdDocxCssLengths(style: string): string {
  if (
    !/(?:min-height|line-height|height|width|margin|padding|top|left|font-size)/i.test(
      style,
    )
  ) {
    return style;
  }
  return style.replace(
    DOCX_ABSURD_LENGTH_RE,
    (match, num: string, unit: string) => {
      const n = Number(num);
      if (!Number.isFinite(n)) return match;
      const pt = cssLengthToPt(n, unit);
      if (pt == null || Math.abs(pt) <= DOCX_MAX_LENGTH_PT) return match;
      return `0${unit}`;
    },
  );
}

/** docx-preview injects ``background: gray`` into a ``<style>`` tag — rewrite it. */
export function neutralizeDocxPreviewChrome(root: HTMLElement): void {
  for (const style of root.querySelectorAll("style")) {
    const text = style.textContent;
    if (!text || !/background:\s*gray/i.test(text)) continue;
    style.textContent = text
      .replace(/background:\s*gray/gi, "background: var(--card)")
      .replace(
        /box-shadow:\s*0 0 10px rgba\(0,\s*0,\s*0,\s*0\.5\)/gi,
        "box-shadow: none",
      );
  }
  for (const el of root.querySelectorAll<HTMLElement>(
    ".docx-doc-wrapper, .docx-wrapper",
  )) {
    el.style.setProperty("background", "var(--card)", "important");
  }
}

/** Post-process rendered DOCX DOM for known layout explosions. */
export function sanitizeDocxPreviewLayout(root: HTMLElement): void {
  for (const el of root.querySelectorAll<HTMLElement>("[style]")) {
    const style = el.getAttribute("style");
    if (!style) continue;
    const next = clampAbsurdDocxCssLengths(style);
    if (next !== style) el.setAttribute("style", next);
  }
}
