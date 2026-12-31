import { useCallback, useEffect, useState, type AnimationEvent } from "react";

export type SlidePanelPhase = "closed" | "opening" | "open" | "closing";

export const SLIDE_PANEL_ENTER_MS = 480;
export const SLIDE_PANEL_EXIT_MS = 400;

export interface SlidePanelMotion {
  phase: SlidePanelPhase;
  isMounted: boolean;
  isOpening: boolean;
  isClosing: boolean;
  onAnimationEnd: (event: AnimationEvent<HTMLElement>) => void;
}

interface UseSlidePanelPhaseOptions {
  enabled?: boolean;
  enterMs?: number;
  exitMs?: number;
}

function prefersReducedMotion(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Tracks GPU-composited slide enter/exit phases without animating layout
 * properties or touching refs during render.
 */
export function useSlidePanelPhase(
  open: boolean,
  options?: UseSlidePanelPhaseOptions,
): SlidePanelMotion {
  const enabled = options?.enabled ?? true;
  const enterMs = options?.enterMs ?? SLIDE_PANEL_ENTER_MS;
  const exitMs = options?.exitMs ?? SLIDE_PANEL_EXIT_MS;

  const [state, setState] = useState<{
    open: boolean;
    enabled: boolean;
    phase: SlidePanelPhase;
  }>(() => ({
    open,
    enabled,
    phase: open ? "open" : "closed",
  }));

  if (state.open !== open || state.enabled !== enabled) {
    const animate = enabled && state.enabled && !prefersReducedMotion();
    const nextPhase: SlidePanelPhase =
      open === state.open || !animate
        ? open
          ? "open"
          : "closed"
        : open
          ? "opening"
          : "closing";
    setState({ open, enabled, phase: nextPhase });
  }

  const phase = state.phase;

  const finish = useCallback(() => {
    setState((prev) => {
      if (prev.phase === "opening") return { ...prev, phase: "open" };
      if (prev.phase === "closing") return { ...prev, phase: "closed" };
      return prev;
    });
  }, []);

  useEffect(() => {
    if (phase !== "opening" && phase !== "closing") return;
    const delay = (phase === "opening" ? enterMs : exitMs) + 48;
    const timer = window.setTimeout(finish, delay);
    return () => window.clearTimeout(timer);
  }, [enterMs, exitMs, finish, phase]);

  const onAnimationEnd = useCallback(
    (event: AnimationEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return;
      finish();
    },
    [finish],
  );

  return {
    phase,
    isMounted: phase !== "closed",
    isOpening: phase === "opening",
    isClosing: phase === "closing",
    onAnimationEnd,
  };
}
