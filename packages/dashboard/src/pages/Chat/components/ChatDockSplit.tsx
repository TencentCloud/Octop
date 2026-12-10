import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  usePanelRef,
  cn,
} from "@octop/ui";

const DOCK_MIN_PX = 280;
const CHAT_MIN_PX = 320;

/** Matches the dock slide in chat.css. */
export const CHAT_DOCK_MOTION_MS = 360;

/** Same curve as `--octop-ease`: cubic-bezier(0.22, 1, 0.36, 1). */
function dockEase(x: number): number {
  const cx = 3 * 0.22;
  const bx = 3 * (0.36 - 0.22) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * 1;
  const by = 3 * (1 - 1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  let t = x;
  for (let i = 0; i < 6; i += 1) {
    const dx = slopeX(t);
    if (Math.abs(dx) < 1e-6) break;
    t = Math.min(1, Math.max(0, t - (sampleX(t) - x) / dx));
  }
  return sampleY(t);
}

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
  /** Popup (and mobile right-as-popup) snaps; in-flow right/bottom eases. */
  instant?: boolean;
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
  instant = false,
  isMobile,
  onCommitSize,
  dock,
  children,
}: ChatDockSplitProps) {
  const { t } = useTranslation();
  const dockPanelRef = usePanelRef();
  const groupElRef = useRef<HTMLDivElement | null>(null);
  const dockSizeRef = useRef(dockSize);
  dockSizeRef.current = dockSize;
  const activeRef = useRef(active);
  activeRef.current = active;
  const orientationRef = useRef(orientation);
  orientationRef.current = orientation;
  const onCommitSizeRef = useRef(onCommitSize);
  onCommitSizeRef.current = onCommitSize;
  // Always mount at 0 so the first open can ease out of an empty track.
  // Later opens call resize(); changing defaultSize would re-register the panel.
  const defaultDockSize = useRef<number | null>(null);
  if (dockMounted && defaultDockSize.current == null) {
    defaultDockSize.current = 0;
  }

  const [seenActive, setSeenActive] = useState(active);
  const [animating, setAnimating] = useState(false);
  if (active !== seenActive) {
    setSeenActive(active);
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (!instant && !reduce) setAnimating(true);
  }

  // Opening restores the saved pixel size inside the panel library before
  // paint. Pin the track at 0 first so the ease grows out of the edge
  // instead of starting from that restored width.
  useLayoutEffect(() => {
    if (!animating || !active || instant) return;
    const panel = dockPanelRef.current;
    if (!panel) return;
    try {
      panel.resize(0);
    } catch (error) {
      if (!panelLayoutPending(error)) throw error;
    }
  }, [animating, active, instant, dockPanelRef]);

  useEffect(() => {
    if (!dockMounted) return;
    const root = groupElRef.current;
    if (!root) return;
    let cancelled = false;
    let raf = 0;

    const resizeTo = (px: number) => {
      const panel = dockPanelRef.current;
      if (!panel) return false;
      try {
        panel.resize(px);
        return true;
      } catch (error) {
        if (!panelLayoutPending(error)) throw error;
        return false;
      }
    };

    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const target = active ? dockSizeRef.current : 0;
    const shouldSlide = animating && !instant && !reduce;

    const stopSlide = () => {
      if (animating) setAnimating(false);
    };

    const start = () => {
      if (cancelled) return false;
      if (!shouldSlide) {
        return resizeTo(target);
      }
      // Open always starts at the edge. A restored offsetWidth here is the
      // size we just cleared, and easing from it would skip the slide.
      let from = 0;
      if (!active) {
        from = dockSizeRef.current;
        try {
          const current = dockPanelRef.current?.getSize().inPixels;
          if (current != null && Number.isFinite(current)) from = current;
        } catch (error) {
          if (!panelLayoutPending(error)) throw error;
        }
      }
      if (Math.abs(from - target) < 1) {
        if (!resizeTo(target)) return false;
        stopSlide();
        return true;
      }
      const t0 = performance.now();
      const step = (now: number) => {
        if (cancelled) return;
        const t = Math.min(1, (now - t0) / CHAT_DOCK_MOTION_MS);
        const px = from + (target - from) * dockEase(t);
        if (!resizeTo(t >= 1 ? target : px)) {
          raf = requestAnimationFrame(step);
          return;
        }
        if (t >= 1) {
          stopSlide();
          return;
        }
        raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
      return true;
    };

    if (!start()) {
      const observer = new ResizeObserver(() => {
        if (start()) observer.disconnect();
      });
      observer.observe(root);
      return () => {
        cancelled = true;
        cancelAnimationFrame(raf);
        observer.disconnect();
      };
    }
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [
    active,
    animating,
    dockMounted,
    dockSize,
    instant,
    orientation,
    dockPanelRef,
  ]);

  useEffect(() => {
    const root = groupElRef.current;
    return () => setDockResizing(root, false);
  }, []);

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

  return (
    <ResizablePanelGroup
      id="chat-dock-split"
      elementRef={groupElRef}
      orientation={orientation}
      resizePreviewMode="panel"
      disableCursor={!active}
      className="min-h-0 min-w-0 flex-1"
      data-dock-motion={
        animating ? (horizontal ? "horizontal" : "vertical") : undefined
      }
      style={{
        overflow: chatOverflow,
        ...(animating
          ? { "--chat-dock-motion-size": `${Math.max(dockSize, 1)}px` }
          : null),
      }}
      onLayoutChanged={(_layout, meta) => {
        if (!meta.isUserInteraction || !activeRef.current) return;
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
        className="h-full min-h-0 w-full min-w-0"
        style={{ overflow: chatOverflow }}
      >
        {children}
      </ResizablePanel>
      {(active || animating) && dockMounted ? (
        <ResizableHandle
          id="chat-dock-separator"
          disableDoubleClick
          aria-label={
            horizontal
              ? t("chat.resizeDock", "调整侧栏宽度")
              : t("chat.resizeDockHeight", "调整底部面板高度")
          }
          className={cn(
            "group/resizer z-10 bg-transparent",
            horizontal ? "w-[var(--chat-dock-gutter,8px)]" : "h-1.5 w-full",
          )}
          onPointerDown={onHandlePointerDown}
        >
          <span
            aria-hidden
            className={cn(
              "octop-resize-bar pointer-events-none absolute opacity-0 transition-opacity duration-150 group-hover/resizer:opacity-100 group-data-[separator=active]/resizer:opacity-100",
              horizontal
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
          defaultSize={defaultDockSize.current ?? 0}
          minSize={active && !animating ? DOCK_MIN_PX : 0}
          maxSize={!active && !animating ? 0 : horizontal ? "70%" : "75%"}
          groupResizeBehavior="preserve-pixel-size"
          className="h-full min-h-0 w-full min-w-0"
          style={{ overflow: splitOverflow }}
          data-dock-collapsed={
            !active && !animating && !overflowVisible ? "" : undefined
          }
        >
          {dock}
        </ResizablePanel>
      ) : null}
    </ResizablePanelGroup>
  );
}
