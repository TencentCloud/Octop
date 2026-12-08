import { useCallback, useEffect, useRef, useState } from "react";

import type { LayoutPoint } from "./knowledgeGraphLayout";
import {
  easeOutCubic,
  IDENTITY_VIEW,
  mix,
  mixView,
  prefersReducedMotion,
  type GraphView,
} from "./knowledgeGraphView";

const LAYOUT_MS = 650;
/** Nodes arrive one after another, most-mentioned first, within this window. */
const STAGGER_MS = 260;
const VIEW_MS = 380;

function canAnimate(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.requestAnimationFrame === "function" &&
    !prefersReducedMotion()
  );
}

export interface LayoutFrame {
  positions: Map<string, LayoutPoint>;
  /** 0→1 for nodes that are new in this layout; absent once they have arrived. */
  appear: Map<string, number>;
}

/**
 * Move nodes to a new layout instead of jumping there.
 *
 * Nodes already on screen glide from where they are, so a growing graph keeps
 * its shape while it settles; new nodes grow in place. The very first layout
 * unfolds from *origin*. The order of *target* sets the arrival order.
 */
export function useAnimatedLayout(
  target: Map<string, LayoutPoint>,
  origin: LayoutPoint,
): LayoutFrame {
  const shown = useRef<Map<string, LayoutPoint>>(new Map());
  const [frame, setFrame] = useState<LayoutFrame>(() =>
    canAnimate()
      ? { positions: new Map(), appear: new Map() }
      : { positions: target, appear: new Map() },
  );
  const originRef = useRef(origin);
  originRef.current = origin;

  useEffect(() => {
    if (!canAnimate() || target.size === 0) {
      shown.current = target;
      setFrame({ positions: target, appear: new Map() });
      return;
    }
    const from = shown.current;
    const first = from.size === 0;
    const starts = new Map<string, LayoutPoint>();
    const delays = new Map<string, number>();
    const fresh: string[] = [];
    for (const [id, point] of target) {
      const previous = from.get(id);
      if (previous) {
        starts.set(id, previous);
      } else {
        starts.set(id, first ? originRef.current : point);
        fresh.push(id);
      }
    }
    fresh.forEach((id, index) => {
      delays.set(
        id,
        fresh.length > 1 ? (index / (fresh.length - 1)) * STAGGER_MS : 0,
      );
    });
    const total = LAYOUT_MS + (fresh.length > 1 ? STAGGER_MS : 0);
    const begin = performance.now();
    let handle = 0;
    const tick = (now: number) => {
      const elapsed = now - begin;
      const positions = new Map<string, LayoutPoint>();
      const appear = new Map<string, number>();
      for (const [id, point] of target) {
        const start = starts.get(id) ?? point;
        const delay = delays.get(id) ?? 0;
        const t = easeOutCubic((elapsed - delay) / LAYOUT_MS);
        positions.set(id, {
          x: mix(start.x, point.x, t),
          y: mix(start.y, point.y, t),
        });
        if (delays.has(id) && t < 1) appear.set(id, t);
      }
      shown.current = positions;
      setFrame({ positions, appear });
      if (elapsed < total) handle = window.requestAnimationFrame(tick);
    };
    handle = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(handle);
  }, [target]);

  return frame;
}

/** Pan/zoom state that can also glide to a new view. */
export function useAnimatedView() {
  const [view, setViewState] = useState<GraphView>(IDENTITY_VIEW);
  const current = useRef<GraphView>(IDENTITY_VIEW);
  const handle = useRef(0);

  const stop = () => {
    if (handle.current) window.cancelAnimationFrame(handle.current);
    handle.current = 0;
  };

  const setView = useCallback(
    (next: GraphView | ((view: GraphView) => GraphView)) => {
      stop();
      const value = typeof next === "function" ? next(current.current) : next;
      current.current = value;
      setViewState(value);
    },
    [],
  );

  const animateTo = useCallback((to: GraphView) => {
    stop();
    if (!canAnimate()) {
      current.current = to;
      setViewState(to);
      return;
    }
    const from = current.current;
    const begin = performance.now();
    const tick = (now: number) => {
      const t = easeOutCubic((now - begin) / VIEW_MS);
      const value = mixView(from, to, t);
      current.current = value;
      setViewState(value);
      handle.current = t < 1 ? window.requestAnimationFrame(tick) : 0;
    };
    handle.current = window.requestAnimationFrame(tick);
  }, []);

  useEffect(() => stop, []);

  return { view, viewRef: current, setView, animateTo };
}
