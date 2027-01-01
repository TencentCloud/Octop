import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { clamp } from "es-toolkit";
import { create } from "zustand";
import { beginPointerDragSession } from "@/hooks/usePointerDragSession";
import { useIsMobile } from "@/hooks/useIsMobile";

export const CHAT_SIDEBAR_KEY = "octop:chat-sidebar:open";
export const CHAT_SIDEBAR_WIDTH_KEY = "octop:chat-sidebar:width";
export const SIDEBAR_WIDTH_MIN = 200;
export const SIDEBAR_WIDTH_MAX = 360;
export const SIDEBAR_WIDTH_DEFAULT = 248;
/** Viewport width at/above which the chat history rail defaults open. */
export const CHAT_SIDEBAR_WIDE_BREAKPOINT = 1200;

/**
 * Resolve initial open state: explicit localStorage preference wins;
 * otherwise default open on wide viewports only. Does not react to resize.
 */
export function resolveChatSidebarDefaultOpen(
  stored: string | null,
  viewportWidth: number,
): boolean {
  if (stored === "true") return true;
  if (stored === "false") return false;
  return viewportWidth >= CHAT_SIDEBAR_WIDE_BREAKPOINT;
}

function loadSidebarWidth(): number {
  try {
    const raw = localStorage.getItem(CHAT_SIDEBAR_WIDTH_KEY);
    if (!raw) return SIDEBAR_WIDTH_DEFAULT;
    const n = Number.parseInt(raw, 10);
    if (
      Number.isFinite(n) &&
      n >= SIDEBAR_WIDTH_MIN &&
      n <= SIDEBAR_WIDTH_MAX
    ) {
      return n;
    }
  } catch {
    /* ignore */
  }
  return SIDEBAR_WIDTH_DEFAULT;
}

function loadInitialSidebarOpen(): boolean {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(CHAT_SIDEBAR_KEY);
  } catch {
    stored = null;
  }
  const width =
    typeof window !== "undefined" && typeof window.innerWidth === "number"
      ? window.innerWidth
      : 0;
  return resolveChatSidebarDefaultOpen(stored, width);
}

export const useChatSidebarStore = create<{
  open: boolean;
  setOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
  mobileOpen: boolean;
  setMobileOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
}>()((set, get) => ({
  // A docked desktop rail must not become a modal over an open team board.
  mobileOpen: false,
  setMobileOpen: (value) =>
    set((state) => ({
      mobileOpen: typeof value === "function" ? value(state.mobileOpen) : value,
    })),
  open: loadInitialSidebarOpen(),
  setOpen: (value) => {
    const prev = get().open;
    const next = typeof value === "function" ? value(prev) : value;
    if (next === prev) return;
    try {
      localStorage.setItem(CHAT_SIDEBAR_KEY, String(next));
    } catch {
      /* ignore */
    }
    set({ open: next });
  },
}));

export function useChatSidebarOpen(): [
  boolean,
  (v: boolean | ((prev: boolean) => boolean)) => void,
] {
  const mobile = useIsMobile();
  const open = useChatSidebarStore((s) => (mobile ? s.mobileOpen : s.open));
  const setOpen = useChatSidebarStore((s) =>
    mobile ? s.setMobileOpen : s.setOpen,
  );
  return [open, setOpen];
}

function clampSidebarWidth(n: number): number {
  return clamp(n, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX);
}

function applySidebarWidth(el: HTMLElement | null, width: number) {
  if (!el) return;
  el.style.width = `${width}px`;
  el.style.minWidth = `${width}px`;
}

/**
 * Sidebar open/width state with a drag-to-resize handle.
 *
 * During drag we write width directly to the sidebar DOM (rAF-batched) so
 * React does not re-render SessionList on every pointermove — that was the
 * main source of jank. React state + localStorage commit only on pointerup.
 */
export function useChatSidebarState(isMobile: boolean) {
  const [sidebarOpen, setSidebarOpen] = useChatSidebarOpen();
  const [sidebarWidth, setSidebarWidth] = useState(loadSidebarWidth);
  const [isSidebarResizing, setIsSidebarResizing] = useState(false);
  const sidebarWidthRef = useRef(sidebarWidth);
  useLayoutEffect(() => {
    sidebarWidthRef.current = sidebarWidth;
  });
  const sidebarElRef = useRef<HTMLDivElement>(null);
  const resizeStartRef = useRef({ x: 0, width: 0 });
  const pendingWidthRef = useRef<number | null>(null);

  const handleSidebarResizeStart = useCallback(
    (e: React.PointerEvent) => {
      if (isMobile || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      const handle = e.currentTarget as HTMLElement;
      if (sidebarElRef.current) sidebarElRef.current.style.transition = "none";
      setIsSidebarResizing(true);
      resizeStartRef.current = {
        x: e.clientX,
        width: sidebarWidthRef.current,
      };
      pendingWidthRef.current = sidebarWidthRef.current;

      beginPointerDragSession({
        pointerId: e.pointerId,
        target: handle,
        cursor: "col-resize",
        onMove: (clientX) => {
          const next = clampSidebarWidth(
            resizeStartRef.current.width + clientX - resizeStartRef.current.x,
          );
          pendingWidthRef.current = next;
          sidebarWidthRef.current = next;
          applySidebarWidth(sidebarElRef.current, next);
        },
        onEnd: () => {
          const finalWidth = pendingWidthRef.current ?? sidebarWidthRef.current;
          pendingWidthRef.current = null;
          if (sidebarElRef.current) sidebarElRef.current.style.transition = "";
          setIsSidebarResizing(false);
          sidebarWidthRef.current = finalWidth;
          applySidebarWidth(sidebarElRef.current, finalWidth);
          setSidebarWidth(finalWidth);
          try {
            localStorage.setItem(CHAT_SIDEBAR_WIDTH_KEY, String(finalWidth));
          } catch {
            /* ignore */
          }
        },
      });
    },
    [isMobile],
  );

  return {
    sidebarOpen,
    setSidebarOpen,
    sidebarWidth,
    isSidebarResizing,
    sidebarElRef,
    handleSidebarResizeStart,
  };
}
