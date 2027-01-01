import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import { pdfjs } from "react-pdf";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { PdfViewerSkeleton } from "./PdfViewerSkeleton";

export function PdfPageSkeletonBlock() {
  return (
    <div
      data-slot="pdf-skeleton-page"
      className="octop-pdf-skel-paper w-full max-w-160 aspect-[1/1.4142] rounded shadow-[0_1px_4px_rgba(0,0,0,0.08)]"
      aria-hidden
    />
  );
}

export { PdfViewerSkeleton };

export const PDF_PREVIEW_CLASS =
  "flex flex-col flex-1 min-h-0 w-full h-full bg-muted focus:outline-none focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2";

export const PDF_TOOLBAR_CLASS =
  "relative flex-none flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-1.5 px-3 border-b border-border bg-card";

export const PDF_SCROLL_CLASS =
  "flex-1 min-h-0 min-w-0 overflow-auto pt-3 px-4 pb-5 overscroll-contain";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2.5;
export const ZOOM_STEP = 0.1;
/** height / width ratio fallback (A4 portrait) until real page sizes load. */
export const DEFAULT_PAGE_RATIO = 1.4142;
/** Eagerly measure this many page ratios on open (rest fill as you scroll). */
export const RATIO_EAGER_PAGES = 32;
/** Extra pages around the visible window to measure ratios for. */
export const RATIO_WINDOW = 4;
/** Pages within this band of the viewport get mounted; outside, placeholder. */
export const VISIBLE_ROOT_MARGIN = "600px 0px";
/**
 * Keep ``<Page>`` mounted within this many pages of ``currentPage`` even after
 * the slot leaves the IO root. Remounting react-pdf canvases on every scroll
 * often paints blank until a full remount/reload.
 */
export const MOUNT_KEEP_RADIUS = 2;
/** Boot overlay fade-out before unmount (ms). */
export const BOOT_FADE_MS = 180;

export type FitMode = "width" | "page" | "manual";

export interface PdfDocumentPreviewProps {
  fileUrl: string;
  filename: string;
}

/** PDF.js outline (bookmark) tree node. */
export interface PdfOutlineItem {
  title: string;
  dest: string | unknown[] | null;
  url?: string | null;
  items?: PdfOutlineItem[];
}

/** Structural subset of ``PDFDocumentProxy`` this viewer needs. */
export type PdfDocumentLike = Pick<
  PDFDocumentProxy,
  "numPages" | "getPage" | "getOutline" | "getDestination" | "getPageIndex"
>;

export async function measurePageRatio(
  pdf: PdfDocumentLike,
  pageNo: number,
): Promise<number> {
  try {
    const page = await pdf.getPage(pageNo);
    const viewport = page.getViewport({ scale: 1 });
    return viewport.width > 0
      ? viewport.height / viewport.width
      : DEFAULT_PAGE_RATIO;
  } catch {
    return DEFAULT_PAGE_RATIO;
  }
}

/** Resolve a bookmark destination (named or explicit) to a 1-based page. */
export async function outlineDestPage(
  pdf: PdfDocumentLike,
  dest: string | unknown[] | null,
): Promise<number | null> {
  if (!dest) return null;
  try {
    const explicit =
      typeof dest === "string" ? await pdf.getDestination(dest) : dest;
    if (!Array.isArray(explicit) || explicit.length === 0) return null;
    const index = await pdf.getPageIndex(explicit[0]);
    return Number.isFinite(index) ? index + 1 : null;
  } catch {
    return null;
  }
}

export function walkOutline(
  items: PdfOutlineItem[],
  visit: (item: PdfOutlineItem) => void,
): void {
  for (const item of items) {
    visit(item);
    if (item.items && item.items.length > 0) walkOutline(item.items, visit);
  }
}

/** Nearest outline item whose dest page is <= current (or exact match). */
export function activeOutlineItem(
  items: PdfOutlineItem[],
  currentPage: number,
  destPages: Map<PdfOutlineItem, number | null>,
): PdfOutlineItem | null {
  let best: PdfOutlineItem | null = null;
  let bestPage = 0;
  walkOutline(items, (item) => {
    const page = destPages.get(item);
    if (page == null || page > currentPage || page < bestPage) return;
    best = item;
    bestPage = page;
  });
  return best;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return (
    target.closest("input, textarea, select, [contenteditable='true']") != null
  );
}

export const supportsIntersectionObserver =
  typeof IntersectionObserver !== "undefined";

/** Merge intersecting slots with pages kept near the reading position. */
export function stickyMountedPages(
  intersecting: ReadonlySet<number>,
  previouslyMounted: ReadonlySet<number>,
  currentPage: number,
  keepRadius: number,
): Set<number> {
  const next = new Set<number>();
  for (const pageNo of intersecting) next.add(pageNo);
  for (const pageNo of previouslyMounted) {
    if (Math.abs(pageNo - currentPage) <= keepRadius) next.add(pageNo);
  }
  if (currentPage > 0) next.add(currentPage);
  return next;
}

export function samePageSet(
  a: ReadonlySet<number>,
  b: ReadonlySet<number>,
): boolean {
  if (a.size !== b.size) return false;
  for (const pageNo of a) {
    if (!b.has(pageNo)) return false;
  }
  return true;
}
