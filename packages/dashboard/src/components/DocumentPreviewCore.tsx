/**
 * Framework-agnostic rich document renderer (PDF / Word / Excel / PPTX).
 *
 * Excel path: SheetJS parses the workbook → native HTML table (+ Ant Design
 * ``Tabs``). Embedded ``xl/media`` images are listed in a gallery below the
 * sheet — they are not mapped into rows (zip order ≠ sheet anchors).
 *
 * Native ``<table>`` (not Ant Design ``Table``) keeps header/body column
 * widths in one layout tree — avoids scroll/ellipsis drift.
 */

import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button, cn } from "@octop/ui";
import { ArrowDownToLine } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isNotFoundApiError } from "../utils/apiError";
import type { DocKind } from "../utils/docKind";
import DocumentPreviewLoading from "./DocumentPreviewLoading";
import { PdfViewerSkeleton } from "./PdfViewerSkeleton";
import {
  DOCX_RENDER_OPTIONS,
  clampAbsurdDocxCssLengths,
  isAbortError,
  isDownloadOnlyKind,
  neutralizeDocxPreviewChrome,
  sanitizeDocxPreviewLayout,
} from "./documentPreviewDocx";
import {
  EXCEL_MAX_COLS,
  EXCEL_MAX_ROWS,
  ExcelPreviewView,
  buildExcelTable,
  extractXlsxMediaDataUrls,
  sheetToMatrix,
  type ExcelMediaItem,
  type ExcelSheetData,
} from "./documentPreviewExcel";

export { DOCX_RENDER_OPTIONS, clampAbsurdDocxCssLengths };

const PdfDocumentPreview = lazy(() => import("./PdfDocumentPreview"));

const VIEWER_EMPTY_CLASS =
  "flex-1 flex flex-col items-center justify-center min-h-0 w-full h-full";
const DOCUMENT_PREVIEW_CLASS =
  "relative flex flex-1 min-h-0 w-full h-full overflow-hidden";
const documentLoadingOverlayClass = (loading: boolean) =>
  cn(
    "absolute inset-0 z-2 flex min-h-0 transition-opacity duration-200",
    loading
      ? "opacity-100 pointer-events-auto"
      : "opacity-0 pointer-events-none",
  );

export interface DocumentPreviewCoreProps {
  kind: DocKind;
  filename: string;
  fetchBlob: (
    onProgress?: (loaded: number, total: number) => void,
    signal?: AbortSignal,
  ) => Promise<Blob>;
  /** Optional download when the kind cannot be rendered (legacy ``.ppt`` / ``.doc``). */
  onDownload?: () => void | Promise<void>;
}

export default function DocumentPreviewCore({
  kind,
  filename,
  fetchBlob,
  onDownload,
}: DocumentPreviewCoreProps) {
  const { t } = useTranslation();
  const [src, setSrc] = useState("");
  /** Real download percent (0-100) while the blob streams in. */
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);
  const onBlobProgress = useCallback((loaded: number, total: number) => {
    if (total > 0) setDownloadPercent((loaded / total) * 100);
  }, []);
  const [loading, setLoading] = useState(true);
  const [loadPhase, setLoadPhase] = useState<"file" | "parse">("file");
  const [error, setError] = useState<"missing" | "error" | null>(null);
  const [empty, setEmpty] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [excelSheets, setExcelSheets] = useState<ExcelSheetData[]>([]);
  const [excelTab, setExcelTab] = useState("0");
  const [excelTruncated, setExcelTruncated] = useState(false);
  const [excelMedia, setExcelMedia] = useState<ExcelMediaItem[]>([]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const objectUrlRef = useRef<string | undefined>(undefined);
  const pptxViewerRef = useRef<{ destroy: () => void } | null>(null);

  const handleDownload = useCallback(() => {
    void onDownload?.();
  }, [onDownload]);

  const handleRetry = useCallback(() => {
    setError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  const activeSheet = useMemo(() => {
    const index = Number(excelTab);
    return excelSheets[Number.isFinite(index) ? index : 0] ?? null;
  }, [excelSheets, excelTab]);

  const activeTable = useMemo(() => {
    if (!activeSheet) return null;
    return buildExcelTable(activeSheet, (n) =>
      t("workspace.excelColumnFallback", "Column {{n}}", { n }),
    );
  }, [activeSheet, t]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadPhase("file");
    setDownloadPercent(null);
    setError(null);
    setEmpty(false);
    setSrc("");
    setExcelSheets([]);
    setExcelTab("0");
    setExcelTruncated(false);
    setExcelMedia([]);
    pptxViewerRef.current?.destroy();
    pptxViewerRef.current = null;
    if (containerRef.current) containerRef.current.innerHTML = "";
    if (isDownloadOnlyKind(kind)) {
      setLoading(false);
      return;
    }

    const abortController = new AbortController();

    const load = async () => {
      try {
        const blob = await fetchBlob(onBlobProgress, abortController.signal);
        if (cancelled) return;
        setLoadPhase("parse");
        setDownloadPercent(null);

        if (kind === "pdf") {
          const pdfBlob =
            blob.type === "application/pdf"
              ? blob
              : new Blob([blob], { type: "application/pdf" });
          const objUrl = URL.createObjectURL(pdfBlob);
          objectUrlRef.current = objUrl;
          setSrc(objUrl);
          setLoading(false);
          return;
        }

        const buf = await blob.arrayBuffer();
        if (cancelled) return;

        if (kind === "word") {
          if (buf.byteLength === 0) {
            if (!cancelled) setEmpty(true);
            if (!cancelled) setLoading(false);
            return;
          }
          const { renderAsync } = await import("docx-preview");
          if (containerRef.current && !cancelled) {
            await renderAsync(
              buf,
              containerRef.current,
              undefined,
              DOCX_RENDER_OPTIONS,
            );
            if (!cancelled && containerRef.current) {
              neutralizeDocxPreviewChrome(containerRef.current);
              sanitizeDocxPreviewLayout(containerRef.current);
            }
          }
        } else if (kind === "excel") {
          const xlsx = await import("xlsx");
          const wb = xlsx.read(buf, { type: "array", cellDates: true });
          let truncated = false;
          const sheets: ExcelSheetData[] = wb.SheetNames.map((name) => {
            const sheet = wb.Sheets[name];
            if (!sheet) return { name, matrix: [] as string[][] };
            const ref = sheet["!ref"];
            if (ref) {
              const range = xlsx.utils.decode_range(ref);
              if (
                range.e.r - range.s.r > EXCEL_MAX_ROWS ||
                range.e.c - range.s.c + 1 > EXCEL_MAX_COLS
              ) {
                truncated = true;
              }
            }
            return { name, matrix: sheetToMatrix(xlsx, sheet) };
          });
          let media: ExcelMediaItem[] = [];
          try {
            media = await extractXlsxMediaDataUrls(buf);
          } catch {
            media = [];
          }
          if (!cancelled) {
            const hasCells = sheets.some((sheet) =>
              sheet.matrix.some((row) =>
                row.some((cell) => String(cell).trim().length > 0),
              ),
            );
            if (!hasCells && media.length === 0) {
              setEmpty(true);
            } else {
              setExcelSheets(sheets);
              setExcelTab("0");
              setExcelTruncated(truncated);
              setExcelMedia(media);
            }
          }
        } else if (kind === "pptx") {
          const { PptxViewer, RECOMMENDED_ZIP_LIMITS } =
            await import("@aiden0z/pptx-renderer");
          if (containerRef.current && !cancelled) {
            const viewer = await PptxViewer.open(buf, containerRef.current, {
              zipLimits: RECOMMENDED_ZIP_LIMITS,
              lazySlides: true,
              lazyMedia: true,
              listOptions: {
                windowed: true,
                initialSlides: 4,
                batchSize: 4,
              },
            });
            if (cancelled) viewer.destroy();
            else pptxViewerRef.current = viewer;
          }
        }
        if (!cancelled) setLoading(false);
      } catch (err) {
        if (cancelled || isAbortError(err)) return;
        // Surface the real cause (chunk load / ZIP parse / library error) —
        // the UI only shows a generic "无法加载预览".
        console.error(
          "[DocumentPreviewCore] preview failed",
          { kind, filename },
          err,
        );
        setError(isNotFoundApiError(err) ? "missing" : "error");
        setLoading(false);
      }
    };

    void load();

    return () => {
      cancelled = true;
      abortController.abort();
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = undefined;
      }
      pptxViewerRef.current?.destroy();
      pptxViewerRef.current = null;
    };
  }, [kind, fetchBlob, reloadNonce, onBlobProgress, filename]);

  if (empty) {
    return (
      <div className={VIEWER_EMPTY_CLASS}>
        <p className="text-muted-foreground m-0">
          {t("workspace.emptyFile", "文件为空")}
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div className={VIEWER_EMPTY_CLASS}>
        <p className="text-muted-foreground mt-0 mx-0 mb-3 text-center">
          {error === "missing"
            ? t(
                "workspace.fileMaybeDeleted",
                "未找到该文件（可能未生成或已被删除）",
              )
            : t("workspace.mediaLoadFailed", "无法加载预览")}
        </p>
        <Button type="default" onClick={handleRetry}>
          {t("workspace.retryPreview", "Retry")}
        </Button>
      </div>
    );
  }

  if (isDownloadOnlyKind(kind)) {
    return (
      <div className={VIEWER_EMPTY_CLASS}>
        <p className="text-muted-foreground mt-0 mx-0 mb-3 text-center">
          {t(
            "workspace.docPreviewUnsupported",
            "Online preview is not available for this document — please download it",
          )}
        </p>
        {onDownload ? (
          <Button
            type="primary"
            icon={<ArrowDownToLine size={14} />}
            onClick={handleDownload}
          >
            {t("common.download", "下载")}
          </Button>
        ) : null}
      </div>
    );
  }

  if (kind === "pdf") {
    if (!src) {
      // Progress-bar skeleton while the blob downloads (large files take seconds).
      return (
        <div className={DOCUMENT_PREVIEW_CLASS}>
          <PdfViewerSkeleton percent={downloadPercent} />
        </div>
      );
    }
    return (
      <div className={DOCUMENT_PREVIEW_CLASS}>
        <Suspense fallback={<PdfViewerSkeleton percent={downloadPercent} />}>
          <PdfDocumentPreview fileUrl={src} filename={filename} />
        </Suspense>
      </div>
    );
  }

  if (kind === "excel") {
    return (
      <div className={DOCUMENT_PREVIEW_CLASS}>
        <ExcelPreviewView
          excelSheets={excelSheets}
          excelTab={excelTab}
          setExcelTab={setExcelTab}
          excelTruncated={excelTruncated}
          excelMedia={excelMedia}
          activeTable={activeTable}
          onDownload={onDownload}
          handleDownload={handleDownload}
        />
        <div
          className={documentLoadingOverlayClass(loading)}
          aria-hidden={!loading}
        >
          <DocumentPreviewLoading
            phase={loadPhase}
            percent={loadPhase === "file" ? downloadPercent : null}
          />
        </div>
      </div>
    );
  }

  return (
    <div className={DOCUMENT_PREVIEW_CLASS}>
      <div
        className={
          kind === "word"
            ? "octop-docx-wrap"
            : "flex-1 min-h-0 w-full overflow-auto p-4 bg-muted overscroll-contain"
        }
        ref={containerRef}
      />
      <div
        className={documentLoadingOverlayClass(loading)}
        aria-hidden={!loading}
      >
        <DocumentPreviewLoading
          phase={loadPhase}
          percent={loadPhase === "file" ? downloadPercent : null}
        />
      </div>
    </div>
  );
}
