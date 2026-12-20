import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

export const canUseDOM = typeof window !== "undefined";

export const useIsoLayoutEffect = canUseDOM ? useLayoutEffect : useEffect;

/** Portal every floating surface into <body> so it escapes transformed parents. */
export function Portal({
  children,
  container,
}: {
  children: React.ReactNode;
  container?: HTMLElement | null;
}) {
  if (!canUseDOM) return null;
  return createPortal(children, container ?? document.body);
}

export type Placement = "top" | "bottom" | "left" | "right";

export interface FloatingOptions {
  placement?: Placement;
  /** Gap between the anchor and the surface, in px. */
  offset?: number;
  /** Match the surface width to the anchor width (selects, dropdowns). */
  matchWidth?: boolean;
  /** Align to the anchor's right edge instead of its left edge. */
  alignEnd?: boolean;
  /** Keep the surface inside the viewport. */
  flip?: boolean;
  minWidth?: number;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * Positions a fixed-position floating surface next to an anchor element.
 * Handles scroll, resize and viewport flipping without extra dependencies.
 */
export function useFloating<Surface extends HTMLElement = HTMLDivElement>(
  anchorRef: RefObject<HTMLElement | null>,
  open: boolean,
  options: FloatingOptions = {},
) {
  const {
    placement = "bottom",
    offset = 6,
    matchWidth = false,
    alignEnd = false,
    flip = true,
    minWidth,
  } = options;
  const surfaceRef = useRef<Surface>(null);
  const [actualSide, setActualSide] = useState<Placement>(placement);
  const [style, setStyle] = useState<CSSProperties>({
    position: "fixed",
    top: -9999,
    left: -9999,
    visibility: "hidden",
  });

  const update = useCallback(() => {
    const anchor = anchorRef.current;
    const surface = surfaceRef.current;
    if (!anchor || !surface) return;
    const a = anchor.getBoundingClientRect();
    const s = surface.getBoundingClientRect();
    // Prefer untransformed layout dimensions over getBoundingClientRect() so
    // entry animations like `.animate-in` (`transform: scale(0.97) -> 1`) do
    // not shrink the initial measurement and cause a jump on the next frame.
    const surfaceWidth = surface.offsetWidth || s.width;
    const surfaceHeight = surface.offsetHeight || s.height;
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const margin = 8;

    let side = placement;
    if (flip) {
      if (
        side === "bottom" &&
        a.bottom + offset + surfaceHeight > vh - margin
      ) {
        side = a.top - offset - surfaceHeight > margin ? "top" : "bottom";
      } else if (side === "top" && a.top - offset - surfaceHeight < margin) {
        side =
          a.bottom + offset + surfaceHeight < vh - margin ? "bottom" : "top";
      } else if (
        side === "right" &&
        a.right + offset + surfaceWidth > vw - margin
      ) {
        side = "left";
      } else if (side === "left" && a.left - offset - surfaceWidth < margin) {
        side = "right";
      }
    }

    // Anchor `top` placement via CSS `bottom` and `alignEnd`/`left` via CSS
    // `right` when the surface fits in the viewport. That keeps the anchored
    // edge locked to the trigger even if async content changes the surface size
    // (e.g. a loading spinner expanding into a breakdown list).
    let top: number | undefined;
    let bottom: number | undefined;
    let left: number | undefined;
    let right: number | undefined;

    if (side === "top") {
      const bottomEdge = a.top - offset;
      if (bottomEdge - surfaceHeight >= margin && bottomEdge <= vh - margin) {
        bottom = Math.round(vh - bottomEdge);
      } else {
        top = Math.round(
          clamp(
            bottomEdge - surfaceHeight,
            margin,
            vh - surfaceHeight - margin,
          ),
        );
      }
    } else if (side === "bottom") {
      top = Math.round(
        clamp(a.bottom + offset, margin, vh - surfaceHeight - margin),
      );
    } else {
      top = Math.round(clamp(a.top, margin, vh - surfaceHeight - margin));
    }

    if (side === "top" || side === "bottom") {
      if (alignEnd) {
        const rightEdge = a.right;
        if (rightEdge - surfaceWidth >= margin && rightEdge <= vw - margin) {
          right = Math.round(vw - rightEdge);
        } else {
          left = Math.round(
            clamp(rightEdge - surfaceWidth, margin, vw - surfaceWidth - margin),
          );
        }
      } else {
        left = Math.round(clamp(a.left, margin, vw - surfaceWidth - margin));
      }
    } else if (side === "left") {
      const rightEdge = a.left - offset;
      if (rightEdge - surfaceWidth >= margin && rightEdge <= vw - margin) {
        right = Math.round(vw - rightEdge);
      } else {
        left = Math.round(
          clamp(rightEdge - surfaceWidth, margin, vw - surfaceWidth - margin),
        );
      }
    } else {
      left = Math.round(
        clamp(a.right + offset, margin, vw - surfaceWidth - margin),
      );
    }

    const transformOrigin =
      side === "bottom"
        ? alignEnd
          ? "top right"
          : "top left"
        : side === "top"
          ? alignEnd
            ? "bottom right"
            : "bottom left"
          : side === "left"
            ? "right center"
            : "left center";

    const next: CSSProperties = {
      position: "fixed",
      top,
      bottom,
      left,
      right,
      width: matchWidth ? Math.round(a.width) : undefined,
      minWidth: matchWidth ? undefined : minWidth,
      transformOrigin,
      visibility: "visible",
      // Popups portal to <body>, so a host that stacks its own overlay above
      // 1200 (the floating assistant frame, for one) raises them via this var.
      zIndex: "var(--octop-popup-z-index, 1200)" as unknown as number,
    };

    setActualSide((prev) => (prev === side ? prev : side));
    setStyle((prev) => {
      if (
        prev.position === next.position &&
        prev.top === next.top &&
        prev.bottom === next.bottom &&
        prev.left === next.left &&
        prev.right === next.right &&
        prev.width === next.width &&
        prev.minWidth === next.minWidth &&
        prev.transformOrigin === next.transformOrigin &&
        prev.visibility === next.visibility &&
        prev.zIndex === next.zIndex
      ) {
        return prev;
      }
      return next;
    });
  }, [anchorRef, placement, offset, matchWidth, alignEnd, flip, minWidth]);

  useIsoLayoutEffect(() => {
    if (!open) return;
    update();
    const raf = requestAnimationFrame(update);
    const onScroll = () => update();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open, update]);

  // Re-measure when the surface content changes size (async options, etc.).
  useEffect(() => {
    if (!open || !canUseDOM || typeof ResizeObserver === "undefined") return;
    const surface = surfaceRef.current;
    if (!surface) return;
    const observer = new ResizeObserver(() => update());
    observer.observe(surface);
    return () => observer.disconnect();
  }, [open, update]);

  return { surfaceRef, style, side: actualSide, update };
}

const OVERLAY_ENTER_MS = 150;

/**
 * Keeps a floating surface mounted long enough for its exit animation to play.
 *
 * Rapid open/close must not restart the enter animation from opacity 0 while the
 * node is still mounted — that is the "flash" when clicking a dropdown quickly.
 */
export function useFloatingPresence(open: boolean, exitMs = 100) {
  const [mounted, setMounted] = useState(open);
  // Only attach `data-open` (enter keyframes) on a fresh mount from closed.
  const [animateEnter, setAnimateEnter] = useState(open);
  const openRef = useRef(open);
  const mountedRef = useRef(mounted);
  const openedAtRef = useRef(open && canUseDOM ? performance.now() : 0);
  mountedRef.current = mounted;

  useEffect(() => {
    const wasOpen = openRef.current;
    openRef.current = open;

    if (open) {
      if (!wasOpen) {
        openedAtRef.current = canUseDOM ? performance.now() : 0;
        // Fresh open from unmounted: play enter. Interrupted exit: keep visible.
        setAnimateEnter(!mountedRef.current);
        setMounted(true);
      }
      return;
    }

    if (!mountedRef.current) return;

    setAnimateEnter(false);

    if (
      canUseDOM &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)")?.matches
    ) {
      setMounted(false);
      return;
    }

    // Double-click / toggle before enter finished: snap closed, no exit flash.
    const openFor = canUseDOM
      ? performance.now() - openedAtRef.current
      : exitMs;
    if (openFor < OVERLAY_ENTER_MS) {
      setMounted(false);
      return;
    }

    const timer = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(timer);
  }, [open, exitMs]);

  // Drop enter attrs after the keyframes finish so a later `data-side` flip
  // cannot restart the animation.
  useEffect(() => {
    if (!open || !animateEnter || !canUseDOM) return;
    const timer = window.setTimeout(
      () => setAnimateEnter(false),
      OVERLAY_ENTER_MS,
    );
    return () => window.clearTimeout(timer);
  }, [open, animateEnter]);

  return {
    mounted: open || mounted,
    exiting: !open && mounted,
    animateEnter: open && animateEnter,
  };
}

/**
 * Open dismissable layers, oldest first. Escape belongs to the topmost one
 * only — otherwise a drawer opened over another drawer (or a select inside a
 * drawer) would close every layer at once.
 */
const dismissLayers: Array<{ id: symbol; escape: () => void }> = [];

function pushLayer(id: symbol, escape: () => void) {
  dismissLayers.push({ id, escape });
  return () => {
    const index = dismissLayers.findIndex((layer) => layer.id === id);
    if (index >= 0) dismissLayers.splice(index, 1);
  };
}

function bindEscape(id: symbol) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    const top = dismissLayers[dismissLayers.length - 1];
    if (!top || top.id !== id) return;
    event.stopPropagation();
    top.escape();
  };
  document.addEventListener("keydown", onKeyDown);
  return () => document.removeEventListener("keydown", onKeyDown);
}

/**
 * Escape-only dismissal for surfaces that already own their outside click
 * (a modal / drawer mask). Listening for pointer-down here would close them
 * whenever a child dropdown clicks — those panels portal into `<body>`, so
 * they are "outside" by DOM ancestry even though they belong to the dialog.
 */
export function useEscape(onEscape: () => void, active: boolean) {
  const idRef = useRef(Symbol("escape-layer"));
  const latest = useRef(onEscape);
  latest.current = onEscape;

  useEffect(() => {
    if (!active || !canUseDOM) return;
    const id = idRef.current;
    const pop = pushLayer(id, () => latest.current());
    const unbind = bindEscape(id);
    return () => {
      unbind();
      pop();
    };
  }, [active]);
}

/** Dismiss helper: pointer-down outside + Escape. */
export function useDismiss(
  refs: RefObject<HTMLElement | null>[],
  onDismiss: () => void,
  active: boolean,
) {
  const layerRef = useRef(Symbol("dismiss-layer"));
  // Callers pass fresh closures every render; keep the listener stable and
  // read the latest values so the layer keeps its place in the stack.
  const latest = useRef({ refs, onDismiss });
  latest.current = { refs, onDismiss };

  useEffect(() => {
    if (!active || !canUseDOM) return;
    const layer = layerRef.current;
    const pop = pushLayer(layer, () => latest.current.onDismiss());
    const unbind = bindEscape(layer);

    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      const inside = latest.current.refs.some((ref) =>
        ref.current?.contains(target),
      );
      if (!inside) latest.current.onDismiss();
    };
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("touchstart", onPointerDown, true);
    return () => {
      unbind();
      pop();
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("touchstart", onPointerDown, true);
    };
  }, [active]);
}

let lockCount = 0;
/** Reference-counted body scroll lock for modal + drawer stacks. */
export function useBodyScrollLock(active: boolean) {
  useEffect(() => {
    if (!active || !canUseDOM) return;
    lockCount += 1;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      lockCount -= 1;
      if (lockCount === 0) document.body.style.overflow = previous;
    };
  }, [active]);
}

/** Focus trap good enough for dialogs: keep Tab cycling inside the surface. */
export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
) {
  useEffect(() => {
    if (!active || !canUseDOM) return;
    const surface = ref.current;
    if (!surface) return;
    const selector =
      'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
    const previous = document.activeElement as HTMLElement | null;
    const focusFirst = () => {
      const nodes = surface.querySelectorAll<HTMLElement>(selector);
      const target =
        nodes[0] ?? (surface.hasAttribute("tabindex") ? surface : null) ?? null;
      target?.focus();
    };
    const raf = requestAnimationFrame(focusFirst);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const nodes = Array.from(
        surface.querySelectorAll<HTMLElement>(selector),
      ).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    surface.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      surface.removeEventListener("keydown", onKeyDown);
      if (previous && previous.isConnected) previous.focus();
    };
  }, [ref, active]);
}
