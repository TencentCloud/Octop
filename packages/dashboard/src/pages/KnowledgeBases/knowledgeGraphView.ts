import type { LayoutPoint } from "./knowledgeGraphLayout";

export const TYPE_COLORS: Record<string, string> = {
  person: "#4c8df6",
  organization: "#9a6ae8",
  location: "#2fa87a",
  product: "#f08c3a",
  technology: "#18a5b8",
  event: "#e5607c",
  document: "#b08a4f",
  concept: "#7d8ce0",
  time: "#c9a227",
  other: "#8c96a3",
};

export const ENTITY_TYPES = [
  "person",
  "organization",
  "location",
  "product",
  "technology",
  "event",
  "document",
  "concept",
  "time",
  "other",
] as const;

/** The legend type of an entity; anything unknown is "other". */
export function entityType(type: string): string {
  return (ENTITY_TYPES as readonly string[]).includes(type) ? type : "other";
}

/** Pan and zoom of the graph canvas: screen = point * scale + (x, y). */
export interface GraphView {
  x: number;
  y: number;
  scale: number;
}

export const IDENTITY_VIEW: GraphView = { x: 0, y: 0, scale: 1 };
export const MIN_SCALE = 0.3;
export const MAX_SCALE = 5;

export function clampScale(scale: number): number {
  return Math.min(Math.max(scale, MIN_SCALE), MAX_SCALE);
}

/** Zoom by *factor* while the canvas point *at* stays under the cursor. */
export function zoomAt(
  view: GraphView,
  factor: number,
  at: LayoutPoint,
): GraphView {
  const scale = clampScale(view.scale * factor);
  const ratio = scale / view.scale;
  return {
    scale,
    x: at.x - (at.x - view.x) * ratio,
    y: at.y - (at.y - view.y) * ratio,
  };
}

/** The view that puts *point* in the middle of the canvas at *scale*. */
export function centerOn(
  point: LayoutPoint,
  scale: number,
  width: number,
  height: number,
): GraphView {
  const next = clampScale(scale);
  return {
    scale: next,
    x: width / 2 - point.x * next,
    y: height / 2 - point.y * next,
  };
}

/**
 * The view that fits every point inside the canvas with *margin* to spare.
 *
 * Never zooms in past 1: the layout already fills the canvas, so a fit only
 * has to undo panning, zooming and dragged nodes, not blow up a small graph.
 */
export function fitView(
  points: Iterable<LayoutPoint>,
  width: number,
  height: number,
  margin = 56,
): GraphView {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  if (!Number.isFinite(minX)) return IDENTITY_VIEW;
  const spanX = Math.max(maxX - minX, 1);
  const spanY = Math.max(maxY - minY, 1);
  const scale = clampScale(
    Math.min((width - margin * 2) / spanX, (height - margin * 2) / spanY, 1),
  );
  return centerOn(
    { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    scale,
    width,
    height,
  );
}

export function easeOutCubic(t: number): number {
  const clamped = Math.min(Math.max(t, 0), 1);
  return 1 - (1 - clamped) ** 3;
}

export function mix(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

export function mixView(from: GraphView, to: GraphView, t: number): GraphView {
  return {
    x: mix(from.x, to.x, t),
    y: mix(from.y, to.y, t),
    scale: mix(from.scale, to.scale, t),
  };
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export interface LabelCandidate {
  id: string;
  /** Text anchor: horizontal middle, baseline. */
  x: number;
  y: number;
  text: string;
  /** Drawn even when it collides (the focused or selected entity). */
  force?: boolean;
}

/** Rough rendered width: CJK glyphs are about one em, Latin about 0.6 em. */
export function textWidth(text: string, fontSize: number): number {
  let width = 0;
  for (let i = 0; i < text.length; i += 1) {
    width += text.charCodeAt(i) >= 0x2e80 ? fontSize : fontSize * 0.6;
  }
  return width;
}

export interface LabelBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Ids of the labels that fit without overlapping, taken in the given order.
 *
 * Callers pass the most important labels first, so on a crowded canvas the
 * well-known entities keep their names and zooming in reveals the rest.
 * *placed* collects the boxes taken, so a later call can fit around them.
 */
export function placeLabels(
  candidates: LabelCandidate[],
  fontSize: number,
  placed: LabelBox[] = [],
): Set<string> {
  const pad = fontSize * 0.3;
  const shown = new Set<string>();
  for (const candidate of candidates) {
    const half = textWidth(candidate.text, fontSize) / 2 + pad;
    const box = {
      left: candidate.x - half,
      right: candidate.x + half,
      top: candidate.y - fontSize - pad,
      bottom: candidate.y + fontSize * 0.3 + pad,
    };
    const collides = placed.some(
      (other) =>
        other.left < box.right &&
        box.left < other.right &&
        other.top < box.bottom &&
        box.top < other.bottom,
    );
    if (collides && !candidate.force) continue;
    placed.push(box);
    shown.add(candidate.id);
  }
  return shown;
}
