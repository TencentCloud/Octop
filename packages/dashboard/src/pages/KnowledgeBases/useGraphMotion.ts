import { useLayoutEffect, useRef } from "react";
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
const STAGGER_MS = 260;
const VIEW_MS = 380;

export interface GraphFrame {
  positions: Map<string, LayoutPoint>;
  appear: Map<string, number>;
  view: GraphView;
}

type Paint = (frame: GraphFrame) => void;

/** One paint per frame, even when camera, nodes and pointer all move together. */
function createMotion() {
  const frame: GraphFrame = {
    positions: new Map(),
    appear: new Map(),
    view: IDENTITY_VIEW,
  };
  let moveNodes: ((now: number) => boolean) | undefined;
  let moveCamera: ((now: number) => boolean) | undefined;
  let handle = 0;

  function tick(now: number) {
    handle = 0;
    if (moveNodes && !moveNodes(now)) moveNodes = undefined;
    if (moveCamera && !moveCamera(now)) moveCamera = undefined;
    motion.paint(frame);
    if (moveNodes || moveCamera) draw();
  }

  function draw() {
    if (!handle) handle = window.requestAnimationFrame(tick);
  }

  const motion = {
    frame,
    paint: (() => {}) as Paint,
    draw,
    stop() {
      window.cancelAnimationFrame(handle);
      handle = 0;
      moveNodes = moveCamera = undefined;
    },
    setView(to: GraphView, animate = false) {
      moveCamera = undefined;
      if (!animate || prefersReducedMotion()) {
        frame.view = to;
        draw();
        return;
      }
      const from = frame.view;
      const begin = performance.now();
      moveCamera = (now) => {
        const t = easeOutCubic((now - begin) / VIEW_MS);
        frame.view = mixView(from, to, t);
        return t < 1;
      };
      draw();
    },
    layout(target: Map<string, LayoutPoint>, origin: LayoutPoint) {
      moveNodes = undefined;
      frame.appear.clear();
      if (prefersReducedMotion() || !target.size) {
        frame.positions = target;
        draw();
        return;
      }
      const from = frame.positions;
      const delays = new Map<string, number>();
      for (const id of target.keys()) {
        if (!from.has(id)) delays.set(id, delays.size);
      }
      const stagger = STAGGER_MS / Math.max(1, delays.size - 1);
      const begin = performance.now();
      frame.positions = new Map();
      moveNodes = (now) => {
        const elapsed = now - begin;
        for (const [id, point] of target) {
          const start = from.get(id) ?? (from.size ? point : origin);
          const delay = (delays.get(id) ?? 0) * stagger;
          const t = easeOutCubic((elapsed - delay) / LAYOUT_MS);
          frame.positions.set(id, {
            x: mix(start.x, point.x, t),
            y: mix(start.y, point.y, t),
          });
          if (delays.has(id)) frame.appear.set(id, t);
        }
        return elapsed < LAYOUT_MS + (delays.size > 1 ? STAGGER_MS : 0);
      };
      draw();
    },
  };
  return motion;
}

export function useGraphMotion(
  layout: Map<string, LayoutPoint>,
  origin: LayoutPoint,
  paint: Paint,
) {
  const ref = useRef<ReturnType<typeof createMotion> | null>(null);
  if (!ref.current) ref.current = createMotion();
  const motion = ref.current;
  useLayoutEffect(() => motion.stop, [motion]);
  useLayoutEffect(() => {
    motion.paint = paint;
    motion.draw();
  }, [motion, paint]);
  useLayoutEffect(() => {
    motion.layout(layout, origin);
    // A resize will supply a new layout. The origin only seeds new nodes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [motion, layout]);
  return motion;
}
