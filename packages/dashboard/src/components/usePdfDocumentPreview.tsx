import { clamp, round } from "es-toolkit";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { cn, useCommittedRef } from "@octop/ui";
import { useIsMobile } from "../hooks/useIsMobile";
import {
  MIN_ZOOM,
  MAX_ZOOM,
  DEFAULT_PAGE_RATIO,
  RATIO_EAGER_PAGES,
  RATIO_WINDOW,
  VISIBLE_ROOT_MARGIN,
  MOUNT_KEEP_RADIUS,
  BOOT_FADE_MS,
  FitMode,
  PdfDocumentPreviewProps,
  PdfOutlineItem,
  PdfDocumentLike,
  measurePageRatio,
  outlineDestPage,
  walkOutline,
  activeOutlineItem,
  isEditableTarget,
  supportsIntersectionObserver,
  stickyMountedPages,
  samePageSet,
} from "./pdfPreviewShared";

export function usePdfDocumentPreview({
  fileUrl,
  filename,
}: PdfDocumentPreviewProps) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const hoveredRef = useRef(false);
  const [numPages, setNumPages] = useState(0);
  const [pageWidth, setPageWidth] = useState(720);
  const [zoom, setZoom] = useState(1);
  const [fitMode, setFitMode] = useState<FitMode>("width");
  const [loadFailed, setLoadFailed] = useState(false);
  const [docReady, setDocReady] = useState(false);
  const [firstPageReady, setFirstPageReady] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  /** height / width ratio per page at scale 1 — exact placeholder heights. */
  const [pageRatios, setPageRatios] = useState<number[]>([]);
  /** Pages whose ratios were measured from pdf.js (vs default placeholder). */
  const measuredRatioPagesRef = useRef(new Set<number>());
  /** Slots currently intersecting the padded scroll root. */
  const intersectingRef = useRef<Set<number>>(new Set());
  /** Pages with a mounted ``<Page>`` (sticky around current page). */
  const mountedRef = useRef<Set<number>>(new Set());
  const [visiblePages, setVisiblePages] = useState<ReadonlySet<number>>(
    () => new Set<number>(),
  );
  const [currentPage, setCurrentPage] = useState(1);
  const currentPageRef = useCommittedRef(currentPage);
  const [pageInput, setPageInput] = useState("1");
  const pageInputFocusedRef = useRef(false);
  /** Loaded PDF instance — kept for lazy bookmark destination resolution. */
  const pdfRef = useRef<PdfDocumentLike | null>(null);
  /** Bookmark tree; ``null`` until fetched (``[]`` means the PDF has none). */
  const [outline, setOutline] = useState<PdfOutlineItem[] | null>(null);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const destPageCacheRef = useRef(new Map<PdfOutlineItem, number | null>());
  const [outlineDestVersion, setOutlineDestVersion] = useState(0);
  const [bootOverlayMounted, setBootOverlayMounted] = useState(true);
  const [bootOverlayFading, setBootOverlayFading] = useState(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.floor(el.clientWidth - 32);
      if (next <= 0) return;
      setPageWidth((prev) => (next === prev ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reset viewer state when the file CHANGES — skip the mount run so a
  // fast (effect-time) onLoadSuccess cannot race the reset below.
  const mountedFileUrlRef = useRef(fileUrl);
  useEffect(() => {
    if (mountedFileUrlRef.current === fileUrl) return;
    mountedFileUrlRef.current = fileUrl;
    setNumPages(0);
    setLoadFailed(false);
    setZoom(1);
    setFitMode("width");
    setDocReady(false);
    setFirstPageReady(false);
    setPageRatios([]);
    measuredRatioPagesRef.current = new Set();
    setCurrentPage(1);
    setPageInput("1");
    setReloadKey(0);
    intersectingRef.current = new Set();
    mountedRef.current = new Set();
    setVisiblePages(new Set());
    pdfRef.current = null;
    setOutline(null);
    setOutlineOpen(false);
    destPageCacheRef.current = new Map();
    setOutlineDestVersion(0);
    setBootOverlayMounted(true);
    setBootOverlayFading(false);
    const el = scrollRef.current;
    if (el) el.scrollTop = 0;
  }, [fileUrl]);

  // Track intersecting slots; keep ``<Page>`` sticky near the current page so
  // scroll remounts do not leave blank react-pdf canvases.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || numPages === 0 || !supportsIntersectionObserver) return;
    const io = new IntersectionObserver(
      (entries) => {
        const intersecting = new Set(intersectingRef.current);
        let intersectingChanged = false;
        for (const entry of entries) {
          const pageNo = Number((entry.target as HTMLElement).dataset.pdfPage);
          if (!Number.isFinite(pageNo) || pageNo <= 0) continue;
          if (entry.isIntersecting) {
            if (!intersecting.has(pageNo)) {
              intersecting.add(pageNo);
              intersectingChanged = true;
            }
          } else if (intersecting.has(pageNo)) {
            intersecting.delete(pageNo);
            intersectingChanged = true;
          }
        }
        if (!intersectingChanged) return;
        intersectingRef.current = intersecting;
        const next = stickyMountedPages(
          intersecting,
          mountedRef.current,
          currentPageRef.current,
          MOUNT_KEEP_RADIUS,
        );
        if (samePageSet(next, mountedRef.current)) return;
        mountedRef.current = next;
        setVisiblePages(next);
      },
      { root: el, rootMargin: VISIBLE_ROOT_MARGIN },
    );
    for (const node of el.querySelectorAll<HTMLElement>("[data-pdf-page]")) {
      io.observe(node);
    }
    return () => io.disconnect();
  }, [currentPageRef, numPages]);

  // When the reading page moves, drop far sticky mounts outside the keep band.
  useEffect(() => {
    if (numPages === 0) return;
    const next = stickyMountedPages(
      intersectingRef.current,
      mountedRef.current,
      currentPage,
      MOUNT_KEEP_RADIUS,
    );
    if (samePageSet(next, mountedRef.current)) return;
    mountedRef.current = next;
    setVisiblePages(next);
  }, [currentPage, numPages]);

  // Current page = most visible slot (highest intersection ratio, else closest to top).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || numPages === 0 || !supportsIntersectionObserver) return;
    const ratios = new Map<number, number>();
    const tops = new Map<number, number>();
    const pick = () => {
      let bestPage = 0;
      let bestRatio = -1;
      let bestTopDist = Number.POSITIVE_INFINITY;
      const rootTop = el.getBoundingClientRect().top;
      for (const [pageNo, ratio] of ratios) {
        const top = tops.get(pageNo) ?? rootTop;
        const topDist = Math.abs(top - rootTop);
        if (
          ratio > bestRatio + 0.001 ||
          (Math.abs(ratio - bestRatio) <= 0.001 && topDist < bestTopDist)
        ) {
          bestRatio = ratio;
          bestTopDist = topDist;
          bestPage = pageNo;
        }
      }
      if (bestPage > 0) {
        setCurrentPage((prev) => (prev === bestPage ? prev : bestPage));
      }
    };
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pageNo = Number((entry.target as HTMLElement).dataset.pdfPage);
          if (!Number.isFinite(pageNo) || pageNo <= 0) continue;
          if (entry.isIntersecting && entry.intersectionRatio > 0) {
            ratios.set(pageNo, entry.intersectionRatio);
            tops.set(pageNo, entry.boundingClientRect.top);
          } else {
            ratios.delete(pageNo);
            tops.delete(pageNo);
          }
        }
        pick();
      },
      {
        root: el,
        threshold: [0, 0.1, 0.25, 0.5, 0.75, 1],
      },
    );
    for (const node of el.querySelectorAll<HTMLElement>("[data-pdf-page]")) {
      io.observe(node);
    }
    return () => io.disconnect();
  }, [currentPageRef, numPages]);

  useEffect(() => {
    if (pageInputFocusedRef.current) return;
    setPageInput(String(currentPage));
  }, [currentPage]);

  const handleLoadSuccess = useCallback((pdf: PdfDocumentLike) => {
    pdfRef.current = pdf;
    setNumPages(pdf.numPages);
    setDocReady(true);
    setLoadFailed(false);
    setOutline(null);
    setOutlineOpen(false);
    destPageCacheRef.current = new Map();
    setOutlineDestVersion(0);
    // Mount page 1 immediately so the first canvas can paint under the
    // boot overlay (windowed IO otherwise leaves every slot empty).
    if (pdf.numPages > 0) {
      intersectingRef.current = new Set([1]);
      mountedRef.current = new Set([1]);
      setVisiblePages(new Set([1]));
      setCurrentPage(1);
      setPageInput("1");
    } else {
      setFirstPageReady(true);
    }
    pdf
      .getOutline()
      .then(async (items) => {
        const tree = items ?? [];
        setOutline(tree);
        // Keep outline closed by default — especially on narrow widths.
        // Prefetch dest pages so outline active highlight can resolve.
        const cache = destPageCacheRef.current;
        const tasks: Promise<void>[] = [];
        walkOutline(tree, (item) => {
          if (item.url || !item.dest || cache.has(item)) return;
          tasks.push(
            outlineDestPage(pdf, item.dest).then((page) => {
              cache.set(item, page);
            }),
          );
        });
        if (tasks.length > 0) {
          await Promise.all(tasks);
          setOutlineDestVersion((v) => v + 1);
        }
      })
      .catch(() => setOutline([]));
    // Seed defaults so slots have stable heights, then measure eagerly for
    // the first band and fill the rest as the user scrolls (large PDFs).
    setPageRatios(
      Array.from({ length: pdf.numPages }, () => DEFAULT_PAGE_RATIO),
    );
    measuredRatioPagesRef.current = new Set();
    const eagerCount = Math.min(pdf.numPages, RATIO_EAGER_PAGES);
    if (eagerCount > 0) {
      void Promise.all(
        Array.from({ length: eagerCount }, (_, index) =>
          measurePageRatio(pdf, index + 1),
        ),
      ).then((ratios) => {
        if (pdfRef.current !== pdf) return;
        for (let i = 1; i <= eagerCount; i += 1) {
          measuredRatioPagesRef.current.add(i);
        }
        setPageRatios((prev) => {
          if (prev.length !== pdf.numPages) return prev;
          const next = prev.slice();
          ratios.forEach((ratio, index) => {
            next[index] = ratio;
          });
          return next;
        });
      });
    }
  }, []);

  // Fill page aspect ratios around the visible window (and current page).
  useEffect(() => {
    const pdf = pdfRef.current;
    if (!pdf || numPages === 0) return;
    const want = new Set<number>();
    for (const pageNo of visiblePages) {
      for (let delta = -RATIO_WINDOW; delta <= RATIO_WINDOW; delta += 1) {
        const next = pageNo + delta;
        if (next >= 1 && next <= numPages) want.add(next);
      }
    }
    for (let delta = -RATIO_WINDOW; delta <= RATIO_WINDOW; delta += 1) {
      const next = currentPage + delta;
      if (next >= 1 && next <= numPages) want.add(next);
    }
    const missing = Array.from(want).filter(
      (pageNo) => !measuredRatioPagesRef.current.has(pageNo),
    );
    if (missing.length === 0) return;
    let cancelled = false;
    void Promise.all(
      missing.map(async (pageNo) => {
        const ratio = await measurePageRatio(pdf, pageNo);
        return [pageNo, ratio] as const;
      }),
    ).then((results) => {
      if (cancelled || pdfRef.current !== pdf) return;
      for (const [pageNo] of results) {
        measuredRatioPagesRef.current.add(pageNo);
      }
      setPageRatios((prev) => {
        if (prev.length !== numPages) return prev;
        const next = prev.slice();
        for (const [pageNo, ratio] of results) {
          next[pageNo - 1] = ratio;
        }
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [visiblePages, currentPage, numPages]);

  const renderWidth = Math.max(120, Math.floor(pageWidth * zoom));
  const ratioFor = (pageNo: number) =>
    pageRatios[pageNo - 1] ?? DEFAULT_PAGE_RATIO;
  const bootLoading = !loadFailed && (!docReady || !firstPageReady);

  // Fade boot overlay out, then unmount — interactions unblocked as soon as fade starts.
  useEffect(() => {
    if (bootLoading) {
      setBootOverlayMounted(true);
      setBootOverlayFading(false);
      return;
    }
    setBootOverlayFading(true);
    const timer = window.setTimeout(() => {
      setBootOverlayMounted(false);
      setBootOverlayFading(false);
    }, BOOT_FADE_MS);
    return () => window.clearTimeout(timer);
  }, [bootLoading]);

  const applyFitZoom = useCallback(
    (mode: Exclude<FitMode, "manual">) => {
      const el = scrollRef.current;
      if (!el || pageWidth <= 0) return;
      if (mode === "width") {
        setZoom(1);
        return;
      }
      // Fit page: scale so the current page's full height fits the scroll viewport.
      const availableH = Math.max(80, el.clientHeight - 32);
      const ratio =
        pageRatios[currentPageRef.current - 1] ?? DEFAULT_PAGE_RATIO;
      const pageHAtFitWidth = pageWidth * ratio;
      if (pageHAtFitWidth <= 0) return;
      const next = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, availableH / pageHAtFitWidth),
      );
      setZoom((prev) =>
        Math.abs(prev - next) < 0.001 ? prev : round(next, 2),
      );
    },
    [currentPageRef, pageWidth, pageRatios],
  );

  useEffect(() => {
    if (fitMode === "manual" || numPages === 0 || bootLoading) return;
    applyFitZoom(fitMode);
  }, [fitMode, applyFitZoom, numPages, bootLoading]);

  const scrollToPage = useCallback(
    (pageNo: number) => {
      if (pageNo < 1 || pageNo > numPages) return;
      const el = scrollRef.current?.querySelector<HTMLElement>(
        `[data-pdf-page="${pageNo}"]`,
      );
      // Instant jump: smooth scrolling over dozens of windowed placeholders
      // (whose heights refine as ratios load) drags and re-targets mid-flight.
      el?.scrollIntoView({ behavior: "auto", block: "start" });
      setCurrentPage(pageNo);
      setPageInput(String(pageNo));
    },
    [numPages],
  );

  const commitPageInput = useCallback(() => {
    const parsed = Number.parseInt(pageInput.trim(), 10);
    if (!Number.isFinite(parsed) || numPages <= 0) {
      setPageInput(String(currentPage));
      return;
    }
    const clamped = clamp(parsed, 1, numPages);
    scrollToPage(clamped);
  }, [pageInput, numPages, currentPage, scrollToPage]);

  const bumpZoom = useCallback((next: number) => {
    setFitMode("manual");
    setZoom(clamp(next, MIN_ZOOM, MAX_ZOOM));
  }, []);

  const handleRetry = useCallback(() => {
    setLoadFailed(false);
    setDocReady(false);
    setFirstPageReady(false);
    setNumPages(0);
    setPageRatios([]);
    measuredRatioPagesRef.current = new Set();
    setCurrentPage(1);
    setPageInput("1");
    setOutline(null);
    setOutlineOpen(false);
    pdfRef.current = null;
    destPageCacheRef.current = new Map();
    setOutlineDestVersion(0);
    intersectingRef.current = new Set();
    mountedRef.current = new Set();
    setVisiblePages(new Set());
    setBootOverlayMounted(true);
    setBootOverlayFading(false);
    setReloadKey((k) => k + 1);
  }, []);

  const goToOutlineItem = useCallback(
    async (item: PdfOutlineItem) => {
      if (item.url) {
        window.open(item.url, "_blank", "noopener,noreferrer");
        return;
      }
      const pdf = pdfRef.current;
      if (!pdf || !item.dest) return;
      const cache = destPageCacheRef.current;
      if (!cache.has(item)) {
        cache.set(item, await outlineDestPage(pdf, item.dest));
        setOutlineDestVersion((v) => v + 1);
      }
      const pageNo = cache.get(item);
      if (pageNo) scrollToPage(pageNo);
      if (isMobile) setOutlineOpen(false);
    },
    [scrollToPage, isMobile],
  );

  const activeOutline = useMemo(() => {
    if (!outline || outline.length === 0) return null;
    // outlineDestVersion invalidates when outline destinations resolve into destPageCacheRef.
    void outlineDestVersion;
    return activeOutlineItem(outline, currentPage, destPageCacheRef.current);
  }, [outline, currentPage, outlineDestVersion]);

  const renderOutline = useCallback(
    (items: PdfOutlineItem[], depth: number): ReactNode =>
      items.map((item, index) => {
        const isActive = item === activeOutline;
        const className = cn(
          "block w-full py-1 pl-2.5 pr-1.5 border-0 rounded bg-transparent text-muted-foreground text-xs leading-normal text-left no-underline cursor-pointer truncate hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2",
          isActive && "bg-muted text-primary font-medium hover:text-primary",
        );
        return (
          <div key={`${depth}-${index}`}>
            {item.url ? (
              <a
                className={className}
                style={{ paddingLeft: 10 + depth * 14 }}
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                title={item.title}
              >
                {item.title}
              </a>
            ) : (
              <button
                type="button"
                className={className}
                style={{ paddingLeft: 10 + depth * 14 }}
                title={item.title}
                aria-current={isActive ? "true" : undefined}
                onClick={() => void goToOutlineItem(item)}
              >
                {item.title}
              </button>
            )}
            {item.items && item.items.length > 0
              ? renderOutline(item.items, depth + 1)
              : null}
          </div>
        );
      }),
    [goToOutlineItem, activeOutline],
  );

  // Keyboard when root is focused or hovered — do not steal keys from inputs.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      const root = rootRef.current;
      if (!root) return;
      const focusInside =
        document.activeElement != null && root.contains(document.activeElement);
      if (!hoveredRef.current && !focusInside) return;
      if (numPages <= 0 || bootLoading) return;
      let next: number | null = null;
      switch (e.key) {
        case "ArrowLeft":
        case "PageUp":
          next = Math.max(1, currentPage - 1);
          break;
        case "ArrowRight":
        case "PageDown":
          next = Math.min(numPages, currentPage + 1);
          break;
        case "Home":
          next = 1;
          break;
        case "End":
          next = numPages;
          break;
        default:
          return;
      }
      e.preventDefault();
      if (next !== currentPage) scrollToPage(next);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [numPages, bootLoading, currentPage, scrollToPage]);

  return {
    fileUrl,
    filename,
    t,
    isMobile,
    rootRef,
    scrollRef,
    hoveredRef,
    numPages,
    setNumPages,
    pageWidth,
    setPageWidth,
    zoom,
    setZoom,
    fitMode,
    setFitMode,
    loadFailed,
    setLoadFailed,
    docReady,
    setDocReady,
    firstPageReady,
    setFirstPageReady,
    reloadKey,
    setReloadKey,
    pageRatios,
    setPageRatios,
    measuredRatioPagesRef,
    intersectingRef,
    mountedRef,
    visiblePages,
    setVisiblePages,
    currentPage,
    setCurrentPage,
    currentPageRef,
    pageInput,
    setPageInput,
    pageInputFocusedRef,
    pdfRef,
    outline,
    setOutline,
    outlineOpen,
    setOutlineOpen,
    destPageCacheRef,
    outlineDestVersion,
    setOutlineDestVersion,
    bootOverlayMounted,
    setBootOverlayMounted,
    bootOverlayFading,
    setBootOverlayFading,
    mountedFileUrlRef,
    handleLoadSuccess,
    renderWidth,
    ratioFor,
    bootLoading,
    applyFitZoom,
    scrollToPage,
    commitPageInput,
    bumpZoom,
    handleRetry,
    goToOutlineItem,
    activeOutline,
    renderOutline,
  };
}

export type PdfPreviewModel = ReturnType<typeof usePdfDocumentPreview>;
