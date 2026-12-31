import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  useCommittedRef,
  usePanelRef,
  cn,
} from "@octop/ui";
import {
  useSlidePanelPhase,
  type SlidePanelMotion,
} from "@/hooks/useSlidePanelPhase";

const DOCK_MIN_PX = 280;
const CHAT_MIN_PX = 320;

type SplitAxis = "horizontal" | "vertical";

interface ChatDockSplitProps {
  /** Dock is open in right or bottom mode and should take space. */
  active: boolean;
  orientation: SplitAxis;
  /** Saved dock size along `orientation`, in pixels. Applied when the split opens or the axis changes. */
  dockSize: number;
  /** Keep the dock panel mounted (sessions survive while the dock is closed). */
  dockMounted: boolean;
  /** Let card shadows and the floating popup paint outside the track. */
  overflowVisible: boolean;
  /** Render a transparent gutter handle between framed rounded panes (Project Mode). */
  projectFramed?: boolean;
  /** Temporarily expand the dock across the full split without remounting either pane. */
  maximized?: boolean;
  /** Optional slide animation state managed by the parent. */
  motion?: SlidePanelMotion;
  isMobile: boolean;
  onCommitSize: (axis: SplitAxis, size: number) => void;
  dock: ReactNode;
  children: ReactNode;
}

function panelLayoutPending(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message.includes("constraints not found") ||
      error.message.includes("Layout not found"))
  );
}

function setDockResizing(root: HTMLElement | null, on: boolean) {
  const panel = root?.querySelector("[data-dock-panel]");
  if (!(panel instanceof HTMLElement)) return;
  if (on) panel.setAttribute("data-dock-resizing", "1");
  else panel.removeAttribute("data-dock-resizing");
}

/**
 * Chat column and dock share one shadcn Resizable group.
 * `resizePreviewMode="panel"` updates both tracks on every pointer move.
 * Pixel size is written to storage only when the pointer is released.
 */
export default function ChatDockSplit({
  active,
  orientation,
  dockSize,
  dockMounted,
  overflowVisible,
  projectFramed = false,
  maximized = false,
  motion,
  isMobile,
  onCommitSize,
  dock,
  children,
}: ChatDockSplitProps) {
  const { t } = useTranslation();
  const fallbackMotion = useSlidePanelPhase(active, { enabled: !motion });
  const activeMotion = motion ?? fallbackMotion;
  const { phase, isOpening, isClosing, onAnimationEnd } = activeMotion;
  const isAnimating = isOpening || isClosing;
  const [wasMaximized, setWasMaximized] = useState(false);
  if (active && maximized !== wasMaximized) {
    setWasMaximized(maximized);
  } else if (!active && !isClosing && wasMaximized) {
    setWasMaximized(false);
  }
  const dockPanelRef = usePanelRef();
  const groupElRef = useRef<HTMLDivElement | null>(null);
  const dockSizeRef = useCommittedRef(dockSize);
  const activeRef = useCommittedRef(active);
  const orientationRef = useCommittedRef(orientation);
  const onCommitSizeRef = useCommittedRef(onCommitSize);
  // Capture the initial size on first mount; changing defaultSize later would
  // re-register the panel.
  const [defaultDockSize, setDefaultDockSize] = useState<number | null>(() =>
    dockMounted ? (active ? dockSize : 0) : null,
  );
  if (dockMounted && defaultDockSize === null) {
    setDefaultDockSize(active ? dockSize : 0);
  }

  // Changing `active` or `orientation` updates panel constraints / separator
  // mounting, which makes `Group` re-register asynchronously via state before
  // resetting the layout from its cached sizes. Queue the target size so we
  // apply it once `Group` finishes re-registering (in `onLayoutChanged`) or
  // immediately in `useEffect` when no re-registration occurred.
  const pendingResizeRef = useRef<number | null>(null);

  const flushPendingResize = useCallback(() => {
    const target = pendingResizeRef.current;
    if (target == null) return true;
    const panel = dockPanelRef.current;
    if (!panel) return false;
    pendingResizeRef.current = null;
    try {
      // If opening against stale `maxSize: 0` (or closing against stale
      // `minSize`), `resize` is clamped as a no-op. Check `asPercentage`
      // (reads the store synchronously, unlike `inPixels` which reads DOM
      // layout before React commits) and keep pending so `onLayoutChanged`
      // retries once `Group` commits the updated constraints.
      panel.resize(target);
      const pct = panel.getSize().asPercentage;
      if ((target > 0 && pct <= 0) || (target === 0 && pct > 0)) {
        pendingResizeRef.current = target;
        return false;
      }
      return true;
    } catch (error) {
      pendingResizeRef.current = target;
      if (!panelLayoutPending(error)) throw error;
      return false;
    }
  }, [dockPanelRef]);

  useLayoutEffect(() => {
    if (!dockMounted) {
      pendingResizeRef.current = null;
      return;
    }
    pendingResizeRef.current = active ? dockSizeRef.current : 0;
  }, [active, dockMounted, dockSize, dockSizeRef, orientation]);

  useEffect(() => {
    if (!dockMounted) return;
    const root = groupElRef.current;
    if (!root) return;
    let cancelled = false;

    if (flushPendingResize()) return;
    const observer = new ResizeObserver(() => {
      if (cancelled) return;
      if (flushPendingResize()) observer.disconnect();
    });
    observer.observe(root);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [active, dockMounted, dockSize, orientation, flushPendingResize]);

  useEffect(() => {
    const root = groupElRef.current;
    return () => setDockResizing(root, false);
  }, []);

  useEffect(() => {
    if (!active || !dockMounted) return;
    const raf = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
    return () => window.cancelAnimationFrame(raf);
  }, [active, dockMounted, maximized]);

  const onHandlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    setDockResizing(groupElRef.current, true);
    const stop = () => {
      setDockResizing(groupElRef.current, false);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  const splitOverflow = overflowVisible ? "visible" : "hidden";
  // The closed conversation is its own card, so its shadow has to leave the
  // group. An open bottom dock stays inside the shared frame and can clip.
  const chatOverflow = !active || overflowVisible ? "visible" : "hidden";
  const horizontal = orientation === "horizontal";
  const dockMaximized = Boolean(maximized && active && dockMounted);
  const closingOverlayStyle: CSSProperties | undefined = isClosing
    ? horizontal
      ? {
          width: wasMaximized
            ? "100%"
            : `min(max(${DOCK_MIN_PX}px, ${dockSize}px), 70%)`,
        }
      : {
          height: `min(max(${DOCK_MIN_PX}px, ${dockSize}px), 75%)`,
        }
    : undefined;
  const motionClass = isOpening
    ? horizontal
      ? "octop-panel-enter-right"
      : "octop-panel-enter-bottom"
    : isClosing
      ? horizontal
        ? "octop-panel-exit-right"
        : "octop-panel-exit-bottom"
      : undefined;

  return (
    <ResizablePanelGroup
      id="chat-dock-split"
      elementRef={groupElRef}
      orientation={orientation}
      resizePreviewMode="panel"
      disableCursor={!active}
      className="relative min-h-0 min-w-0 flex-1"
      style={{ overflow: isAnimating ? "hidden" : chatOverflow }}
      onLayoutChanged={(_layout, meta) => {
        if (!meta.isUserInteraction) {
          if (pendingResizeRef.current != null) {
            flushPendingResize();
          }
          return;
        }
        if (!activeRef.current) return;
        const panel = dockPanelRef.current;
        if (!panel) return;
        let px: number;
        try {
          px = panel.getSize().inPixels;
        } catch (error) {
          if (panelLayoutPending(error)) return;
          throw error;
        }
        if (!Number.isFinite(px) || px < DOCK_MIN_PX - 1) return;
        onCommitSizeRef.current(orientationRef.current, Math.round(px));
      }}
    >
      <ResizablePanel
        id="chat-main"
        minSize={horizontal && !isMobile ? CHAT_MIN_PX : 0}
        className={cn(
          "h-full min-h-0 w-full min-w-0",
          dockMaximized && "pointer-events-none opacity-0",
        )}
        style={{ overflow: dockMaximized ? "hidden" : chatOverflow }}
      >
        {children}
      </ResizablePanel>
      {active && dockMounted ? (
        <ResizableHandle
          id="chat-dock-separator"
          disableDoubleClick
          aria-label={
            horizontal
              ? t("chat.resizeDock", "调整侧栏宽度")
              : t("chat.resizeDockHeight", "调整底部面板高度")
          }
          className={cn(
            "group/resizer z-10",
            dockMaximized && "hidden!",
            projectFramed && horizontal
              ? "w-2 bg-transparent after:hidden"
              : "bg-border",
            !projectFramed &&
              (horizontal
                ? "w-px after:w-2"
                : "h-px w-full after:inset-x-0 after:inset-y-auto after:top-1/2 after:left-0 after:h-2 after:w-full after:translate-x-0 after:-translate-y-1/2"),
            projectFramed &&
              !horizontal &&
              "h-2 w-full bg-transparent after:hidden",
          )}
          onPointerDown={onHandlePointerDown}
        >
          <span
            aria-hidden
            className={cn(
              "octop-resize-bar pointer-events-none absolute opacity-0 transition-opacity duration-150 group-hover/resizer:opacity-100 group-data-[separator=active]/resizer:opacity-100",
              projectFramed
                ? horizontal
                  ? "top-1/2 left-1/2 h-10 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-border"
                  : "top-1/2 left-1/2 h-0.5 w-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-border"
                : horizontal
                  ? "inset-y-0 left-1/2 w-0.5 -translate-x-1/2"
                  : "inset-x-0 top-1/2 h-0.5 -translate-y-1/2",
            )}
          />
        </ResizableHandle>
      ) : null}
      {dockMounted ? (
        <ResizablePanel
          id="chat-dock"
          panelRef={dockPanelRef}
          defaultSize={defaultDockSize ?? 0}
          minSize={active ? DOCK_MIN_PX : 0}
          maxSize={active ? (horizontal ? "70%" : "75%") : 0}
          groupResizeBehavior="preserve-pixel-size"
          className="h-full min-h-0 w-full min-w-0"
          style={{
            overflow:
              isClosing || dockMaximized
                ? "visible"
                : isOpening
                  ? "hidden"
                  : splitOverflow,
          }}
        >
          <div
            data-dock-motion={phase}
            onAnimationEnd={onAnimationEnd}
            aria-hidden={isClosing || undefined}
            style={closingOverlayStyle}
            className={cn(
              isClosing
                ? cn(
                    "pointer-events-none absolute z-30 flex min-h-0 min-w-0 flex-col overflow-hidden shadow-lg",
                    horizontal ? "inset-y-0 right-0" : "inset-x-0 bottom-0",
                    projectFramed ? "bg-sidebar" : "bg-background",
                  )
                : dockMaximized
                  ? cn(
                      "absolute inset-0 z-30 flex min-h-0 min-w-0 flex-col",
                      projectFramed ? "bg-sidebar" : "bg-background",
                    )
                  : "flex h-full min-h-0 w-full min-w-0 flex-col",
              motionClass,
            )}
          >
            {dock}
          </div>
        </ResizablePanel>
      ) : null}
    </ResizablePanelGroup>
  );
}
