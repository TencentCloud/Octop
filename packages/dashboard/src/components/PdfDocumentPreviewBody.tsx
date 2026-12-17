import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import { Button, Tooltip } from "@/ui";
import {
  ListTree,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Scan,
} from "lucide-react";
import { Document, Page } from "react-pdf";
import { cn, Sheet, SheetContent, SheetHeader, SheetTitle } from "@octop/ui";
import DocumentPreviewLoading from "./DocumentPreviewLoading";
import { PdfLoadingBar } from "./PdfViewerSkeleton";
import {
  PdfPageSkeletonBlock,
  PDF_PREVIEW_CLASS,
  PDF_TOOLBAR_CLASS,
  PDF_SCROLL_CLASS,
  MIN_ZOOM,
  MAX_ZOOM,
  ZOOM_STEP,
  supportsIntersectionObserver,
} from "./pdfPreviewShared";
import type { PdfPreviewModel } from "./usePdfDocumentPreview";

export function PdfDocumentPreviewBody({
  kbPage,
}: {
  kbPage: PdfPreviewModel;
}) {
  const {
    applyFitZoom,
    bootLoading,
    bootOverlayFading,
    bootOverlayMounted,
    bumpZoom,
    commitPageInput,
    currentPage,
    docReady,
    fileUrl,
    filename,
    fitMode,
    handleLoadSuccess,
    handleRetry,
    hoveredRef,
    isMobile,
    loadFailed,
    numPages,
    outline,
    outlineOpen,
    pageInput,
    pageInputFocusedRef,
    ratioFor,
    reloadKey,
    renderOutline,
    renderWidth,
    rootRef,
    scrollRef,
    setDocReady,
    setFirstPageReady,
    setFitMode,
    setLoadFailed,
    setNumPages,
    setOutlineOpen,
    setPageInput,
    setZoom,
    t,
    visiblePages,
    zoom,
  } = kbPage;
  return (
    <div
      ref={rootRef}
      className={PDF_PREVIEW_CLASS}
      tabIndex={0}
      onMouseEnter={() => {
        hoveredRef.current = true;
      }}
      onMouseLeave={() => {
        hoveredRef.current = false;
      }}
    >
      <div className={PDF_TOOLBAR_CLASS}>
        <div className="inline-flex flex-wrap items-center gap-0.5 min-w-0">
          <Tooltip
            title={
              outline !== null && outline.length === 0
                ? t("workspace.pdfOutlineEmpty", "This document has no outline")
                : t("workspace.pdfOutline", "Outline")
            }
          >
            <span className="inline-flex">
              <Button
                type="text"
                size="small"
                icon={<ListTree size={14} />}
                aria-label={t("workspace.pdfOutline", "Outline")}
                disabled={!outline || outline.length === 0}
                onClick={() => setOutlineOpen((v) => !v)}
              />
            </span>
          </Tooltip>
          {numPages > 0 ? (
            <span className="inline-flex items-center gap-1 mx-1 text-xs text-muted-foreground tabular-nums">
              <input
                className="w-[2.4em] py-px px-1 border border-border rounded bg-card text-foreground text-xs leading-[1.4] text-center tabular-nums focus:outline-none focus:border-primary disabled:opacity-50"
                type="text"
                inputMode="numeric"
                aria-label={t("workspace.pdfGoToPage", "Go to page")}
                value={pageInput}
                disabled={bootLoading}
                onFocus={() => {
                  pageInputFocusedRef.current = true;
                }}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={() => {
                  pageInputFocusedRef.current = false;
                  commitPageInput();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    (e.target as HTMLInputElement).blur();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setPageInput(String(currentPage));
                    (e.target as HTMLInputElement).blur();
                  }
                }}
              />
              <span className="text-muted-foreground" aria-hidden>
                /
              </span>
              <span className="min-w-[1.2em]">{numPages}</span>
            </span>
          ) : null}
          <Button
            type="text"
            size="small"
            icon={<Minus size={14} />}
            aria-label={t("workspace.pdfZoomOut", "Zoom out")}
            disabled={zoom <= MIN_ZOOM || bootLoading}
            onClick={() => bumpZoom(zoom - ZOOM_STEP)}
          />
          <span className="min-w-11 text-center text-xs text-muted-foreground tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <Button
            type="text"
            size="small"
            icon={<Plus size={14} />}
            aria-label={t("workspace.pdfZoomIn", "Zoom in")}
            disabled={zoom >= MAX_ZOOM || bootLoading}
            onClick={() => bumpZoom(zoom + ZOOM_STEP)}
          />
          <Button
            type="text"
            size="small"
            icon={<RotateCcw size={14} />}
            aria-label={t("workspace.pdfZoomReset", "Reset zoom")}
            disabled={zoom === 1 || bootLoading}
            onClick={() => {
              setFitMode("manual");
              setZoom(1);
            }}
          />
          <span
            className="inline-flex items-center ml-1 pl-1 border-l border-border"
            role="group"
          >
            <Tooltip title={t("workspace.pdfFitWidth", "Fit width")}>
              <Button
                type="text"
                size="small"
                className={fitMode === "width" ? "text-primary!" : undefined}
                icon={<Scan size={14} />}
                aria-label={t("workspace.pdfFitWidth", "Fit width")}
                aria-pressed={fitMode === "width"}
                disabled={bootLoading}
                onClick={() => {
                  setFitMode("width");
                  applyFitZoom("width");
                }}
              />
            </Tooltip>
            <Tooltip title={t("workspace.pdfFitPage", "Fit page")}>
              <Button
                type="text"
                size="small"
                className={fitMode === "page" ? "text-primary!" : undefined}
                icon={<Maximize2 size={14} />}
                aria-label={t("workspace.pdfFitPage", "Fit page")}
                aria-pressed={fitMode === "page"}
                disabled={bootLoading}
                onClick={() => {
                  setFitMode("page");
                  applyFitZoom("page");
                }}
              />
            </Tooltip>
          </span>
        </div>
        {numPages > 0 ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            {t("workspace.pdfPageCount", "{{count}} pages", {
              count: numPages,
            })}
          </span>
        ) : (
          /* pdf.js is still parsing the fetched bytes. */
          <PdfLoadingBar />
        )}
      </div>
      <div className="relative flex flex-1 flex-row min-h-0">
        {bootOverlayMounted ? (
          <div
            className={cn(
              "absolute inset-0 z-3 flex min-h-0 transition-opacity duration-180",
              bootOverlayFading
                ? "opacity-0 pointer-events-none"
                : "opacity-100",
            )}
            aria-hidden={bootOverlayFading || !bootLoading}
          >
            <DocumentPreviewLoading
              phase={docReady ? "render" : "parse"}
              fill
            />
          </div>
        ) : null}
        {outlineOpen && outline && outline.length > 0 && !isMobile ? (
          <nav
            className="flex-none w-56 max-w-[40%] overflow-auto overscroll-contain pt-1.5 px-1 pb-3 border-r border-border bg-card"
            aria-label={t("workspace.pdfOutline", "Outline")}
          >
            {renderOutline(outline, 0)}
          </nav>
        ) : null}
        {isMobile ? (
          <Sheet
            open={Boolean(outlineOpen && outline && outline.length > 0)}
            onOpenChange={(nextOpen) => {
              if (!nextOpen) setOutlineOpen(false);
            }}
          >
            <SheetContent
              side="left"
              className="sm:max-w-none"
              style={{ width: 280, maxWidth: "100vw" }}
            >
              <SheetHeader className="shrink-0 border-b border-border pr-12">
                <SheetTitle className="min-w-0 truncate text-base leading-none">
                  {t("workspace.pdfOutline", "Outline")}
                </SheetTitle>
              </SheetHeader>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
                {outline && outline.length > 0
                  ? renderOutline(outline, 0)
                  : null}
              </div>
            </SheetContent>
          </Sheet>
        ) : null}
        <div className={PDF_SCROLL_CLASS} ref={scrollRef}>
          {loadFailed ? (
            <div className="flex flex-col items-center justify-center gap-3 min-h-50 text-muted-foreground text-[13px]">
              <span>
                {t("workspace.mediaLoadFailed", "Could not load preview")}
              </span>
              <Button size="small" onClick={handleRetry}>
                {t("workspace.retryPreview", "Retry")}
              </Button>
            </div>
          ) : (
            <Document
              key={reloadKey}
              file={fileUrl}
              loading={null}
              onLoadSuccess={handleLoadSuccess}
              onLoadError={() => {
                setLoadFailed(true);
                setNumPages(0);
                setDocReady(false);
                setFirstPageReady(false);
              }}
              className="octop-pdf-document"
            >
              {Array.from({ length: numPages }, (_, index) => {
                const pageNo = index + 1;
                const pageHeight = Math.max(
                  120,
                  Math.round(renderWidth * ratioFor(pageNo)),
                );
                const isVisible = visiblePages.has(pageNo);
                return (
                  <div
                    key={`${filename}-${pageNo}`}
                    data-pdf-page={pageNo}
                    className="octop-pdf-page-slot"
                    style={{ width: renderWidth, height: pageHeight }}
                  >
                    {isVisible || !supportsIntersectionObserver ? (
                      <Page
                        pageNumber={pageNo}
                        width={renderWidth}
                        className="octop-pdf-page"
                        renderTextLayer
                        renderAnnotationLayer
                        loading={<PdfPageSkeletonBlock />}
                        onRenderSuccess={() => {
                          if (pageNo === 1) setFirstPageReady(true);
                        }}
                        onRenderError={() => {
                          if (pageNo === 1) setFirstPageReady(true);
                        }}
                      />
                    ) : (
                      <PdfPageSkeletonBlock />
                    )}
                  </div>
                );
              })}
            </Document>
          )}
        </div>
      </div>
    </div>
  );
}
