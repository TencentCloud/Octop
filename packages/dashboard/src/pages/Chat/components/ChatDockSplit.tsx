import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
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
  // Capture the initial size on first mount; changing defaultSize later would
  // re-register the panel.
  const defaultDockSize = useRef<number | null>(null);
  if (dockMounted && defaultDockSize.current == null) {
    defaultDockSize.current = active ? dockSize : 0;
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
  }, [active, dockMounted, dockSize, orientation]);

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
      style={{ overflow: chatOverflow }}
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
        className="h-full min-h-0 w-full min-w-0"
        style={{ overflow: chatOverflow }}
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
            "group/resizer z-10 bg-border",
            horizontal
              ? "w-px after:w-2"
              : "h-px w-full after:inset-x-0 after:inset-y-auto after:top-1/2 after:left-0 after:h-2 after:w-full after:translate-x-0 after:-translate-y-1/2",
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
          minSize={active ? DOCK_MIN_PX : 0}
          maxSize={active ? (horizontal ? "70%" : "75%") : 0}
          groupResizeBehavior="preserve-pixel-size"
          className="h-full min-h-0 w-full min-w-0"
          style={{ overflow: splitOverflow }}
        >
          {dock}
        </ResizablePanel>
      ) : null}
    </ResizablePanelGroup>
  );
}
