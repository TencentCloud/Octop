import { clamp } from "es-toolkit";

/** Thin top progress bar: real percent while downloading, sliding
 *  (indeterminate) while pdf.js parses. */
export function PdfLoadingBar({ percent }: { percent?: number | null }) {
  const clamped =
    percent != null && Number.isFinite(percent)
      ? clamp(Math.round(percent), 2, 100)
      : null;
  return (
    <div
      data-slot="pdf-loading-bar"
      className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5 overflow-hidden"
      aria-hidden
    >
      <div
        className={
          clamped != null
            ? "h-full bg-primary transition-[width] duration-150 ease-out"
            : "octop-pdf-loading-bar-indeterminate"
        }
        style={clamped != null ? { width: `${clamped}%` } : undefined}
      />
    </div>
  );
}

/** Clean paper placeholder (no fake text lines) shared by skeletons. */
function SkelPage() {
  return (
    <div
      data-slot="pdf-skeleton-page"
      className="octop-pdf-skel-paper w-full max-w-160 aspect-[1/1.4142] rounded shadow-[0_1px_4px_rgba(0,0,0,0.08)]"
      aria-hidden
    />
  );
}

/** Full viewer skeleton + real download percent, shown while the blob loads. */
export function PdfViewerSkeleton({ percent }: { percent?: number | null }) {
  return (
    <div
      className="flex h-full min-h-0 w-full flex-1 flex-col bg-muted"
      aria-busy="true"
    >
      <div className="relative flex flex-none flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border bg-card px-3 py-1.5">
        <PdfLoadingBar percent={percent} />
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col items-center gap-3 overflow-auto overscroll-contain px-4 pt-3 pb-5">
        <SkelPage />
        <SkelPage />
      </div>
    </div>
  );
}
