import type { PointerEvent as ReactPointerEvent } from "react";
import { CARD, recordId, type Point } from "./memoryAtlasLayout";
import {
  about,
  cardKey,
  groupKey,
  zero,
  type Camera,
  type Offsets,
} from "./atlasGeometry";
import type { layoutAtlas } from "./memoryAtlasLayout";

export type AtlasGesture = {
  kind: "pan" | "card" | "topic";
  id: string;
  start: Point;
  camera: Camera;
  offset: Point;
  moved: boolean;
};

type AtlasLayout = ReturnType<typeof layoutAtlas>;
type AtlasBox = { x: number; y: number; w: number; h: number };

export function computeAtlasBounds(
  groupsLen: number,
  boxes: AtlasBox[],
): AtlasBox {
  if (!groupsLen) return { x: 0, y: 0, w: 1, h: 1 };
  let x = Infinity;
  let y = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const b of boxes) {
    x = Math.min(x, b.x);
    y = Math.min(y, b.y);
    right = Math.max(right, b.x + b.w);
    bottom = Math.max(bottom, b.y + b.h);
  }
  return { x, y, w: right - x, h: bottom - y };
}

export function localPointerPos(e: ReactPointerEvent): Point {
  const b = e.currentTarget.getBoundingClientRect();
  return { x: e.clientX - b.left, y: e.clientY - b.top };
}

export function computeVisibleAtlasGroups(
  atlas: AtlasLayout,
  boxes: AtlasBox[],
  camera: Camera,
  size: { w: number; h: number },
  offsets: Offsets,
  level: "topics" | "marks" | "cards",
) {
  const margin = 32;
  const left = (-camera.x - margin) / camera.k;
  const top = (-camera.y - margin) / camera.k;
  const right = (size.w - camera.x + margin) / camera.k;
  const bottom = (size.h - camera.y + margin) / camera.k;
  const visibleGroups = atlas.groups.filter((_, i) => {
    const b = boxes[i];
    return (
      b.x + b.w >= left && b.x <= right && b.y + b.h >= top && b.y <= bottom
    );
  });
  const islands = visibleGroups.map((group) => {
    const offset = offsets[groupKey(group.id)] ?? zero;
    const gx = group.x + offset.x;
    const gy = group.y + offset.y;
    const cards =
      level === "topics"
        ? []
        : group.cards.filter((card) => {
            const shift = offsets[cardKey(recordId(card.record))] ?? zero;
            const x = gx + card.x + shift.x;
            const y = gy + card.y + shift.y;
            return (
              x + CARD.w / 2 >= left &&
              x - CARD.w / 2 <= right &&
              y + CARD.h / 2 >= top &&
              y - CARD.h / 2 <= bottom
            );
          });
    return { group, cards };
  });
  return { visibleGroups, islands };
}

export function computeWheelCamera(
  e: WheelEvent,
  viewport: HTMLDivElement,
  camera: Camera,
  minZoom: number,
): Camera {
  const rect = viewport.getBoundingClientRect();
  const delta =
    e.deltaY *
    (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewport.clientHeight : 1);
  return about(
    camera,
    { x: e.clientX - rect.left, y: e.clientY - rect.top },
    Math.max(
      minZoom,
      Math.min(
        3.25,
        camera.k * Math.exp(-Math.max(-160, Math.min(160, delta)) * 0.003),
      ),
    ),
  );
}

export function computeKeyPanCamera(
  key: string,
  camera: Camera,
): Camera | undefined {
  switch (key) {
    case "ArrowLeft":
      return { ...camera, x: camera.x + 70 };
    case "ArrowRight":
      return { ...camera, x: camera.x - 70 };
    case "ArrowUp":
      return { ...camera, y: camera.y + 70 };
    case "ArrowDown":
      return { ...camera, y: camera.y - 70 };
    default:
      return undefined;
  }
}

export function readMotionPaused(): boolean {
  try {
    return sessionStorage.getItem("memory-tree-motion") === "paused";
  } catch {
    return false;
  }
}

export function writeMotionPaused(paused: boolean): void {
  try {
    sessionStorage.setItem("memory-tree-motion", paused ? "paused" : "playing");
  } catch {
    /* optional */
  }
}

export function computeMoveGesturePatch(
  g: AtlasGesture,
  pos: Point,
):
  | { kind: "pan"; camera: Camera }
  | { kind: "offset"; id: string; offset: Point } {
  const dx = pos.x - g.start.x;
  const dy = pos.y - g.start.y;
  if (g.kind === "pan") {
    return {
      kind: "pan",
      camera: { ...g.camera, x: g.camera.x + dx, y: g.camera.y + dy },
    };
  }
  return {
    kind: "offset",
    id: g.id,
    offset: {
      x: g.offset.x + dx / g.camera.k,
      y: g.offset.y + dy / g.camera.k,
    },
  };
}

export function computePinchCamera(
  active: Map<number, Point>,
  pointerId: number,
  old: Point,
  pos: Point,
  camera: Camera,
  minZoom: number,
): Camera {
  const other = Array.from(active).find(([id]) => id !== pointerId)![1];
  const dist = (p: Point) => Math.hypot(p.x - other.x, p.y - other.y);
  const mid = { x: (old.x + other.x) / 2, y: (old.y + other.y) / 2 };
  const next = about(
    camera,
    mid,
    Math.max(
      minZoom,
      Math.min(3.25, (camera.k * dist(pos)) / Math.max(1, dist(old))),
    ),
  );
  return {
    ...next,
    x: next.x + (pos.x - old.x) / 2,
    y: next.y + (pos.y - old.y) / 2,
  };
}

export function createAtlasPointerHandlers({
  pointers,
  gesture,
  skipClick,
  raf,
  live,
  offsets,
  minZoom,
  apply,
  setDrag,
  setOffsets,
}: {
  pointers: { current: Map<number, Point> };
  gesture: { current: AtlasGesture | undefined };
  skipClick: { current: boolean };
  raf: { current: number };
  live: { current: Camera };
  offsets: Offsets;
  minZoom: number;
  apply: (next: Camera) => void;
  setDrag: (dragging: boolean) => void;
  setOffsets: (updater: (previous: Offsets) => Offsets) => void;
}) {
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.currentTarget.contains(e.target as Node)) return;
    cancelAnimationFrame(raf.current);
    const pos = localPointerPos(e);
    pointers.current.set(e.pointerId, pos);
    const target =
      (e.target as Element).closest<HTMLButtonElement>("button") ??
      e.currentTarget;
    target.setPointerCapture(e.pointerId);
    if (pointers.current.size > 1) {
      skipClick.current = true;
      gesture.current = undefined;
      setDrag(true);
      return;
    }
    skipClick.current = false;
    const card = target.dataset.atlasCard;
    const topic = target.dataset.atlasTopic;
    const id = card ? cardKey(card) : topic ? groupKey(topic) : "";
    gesture.current = {
      kind: card ? "card" : topic ? "topic" : "pan",
      id,
      start: pos,
      offset: offsets[id] ?? zero,
      camera: live.current,
      moved: false,
    };
  };

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const active = pointers.current;
    if (!active.has(e.pointerId)) return;
    const old = active.get(e.pointerId)!;
    const pos = localPointerPos(e);
    active.set(e.pointerId, pos);
    if (active.size === 2) {
      apply(
        computePinchCamera(
          active,
          e.pointerId,
          old,
          pos,
          live.current,
          minZoom,
        ),
      );
      return;
    }
    const g = gesture.current;
    if (!g) return;
    if (!g.moved && Math.hypot(pos.x - g.start.x, pos.y - g.start.y) < 5) {
      return;
    }
    g.moved = true;
    skipClick.current = true;
    setDrag(true);
    const patch = computeMoveGesturePatch(g, pos);
    if (patch.kind === "pan") {
      apply(patch.camera);
    } else {
      setOffsets((previous) => ({ ...previous, [patch.id]: patch.offset }));
    }
  };

  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    gesture.current = undefined;
    if (pointers.current.size === 1) {
      const pos = Array.from(pointers.current.values())[0];
      gesture.current = {
        kind: "pan",
        id: "",
        start: pos,
        camera: live.current,
        offset: zero,
        moved: true,
      };
    } else if (!pointers.current.size) {
      setDrag(false);
    }
  };

  return { down, move, up };
}

export function createAtlasStageEvents({
  skipClick,
  live,
  zoom,
  reset,
  fly,
}: {
  skipClick: { current: boolean };
  live: { current: Camera };
  zoom: (factor: number) => void;
  reset: () => void;
  fly: (next: Camera, animate?: boolean) => void;
}) {
  const onClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.target as Node)) return;
    if (skipClick.current && e.detail !== 0) {
      e.stopPropagation();
      e.preventDefault();
      skipClick.current = false;
    }
  };
  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.target as Node)) return;
    if (!(e.target as Element).closest("button")) reset();
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.target as Node)) return;
    if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoom(1.4);
      return;
    }
    if (e.key === "-") {
      e.preventDefault();
      zoom(1 / 1.4);
      return;
    }
    if (e.key === "Home") {
      e.preventDefault();
      reset();
      return;
    }
    const next = computeKeyPanCamera(e.key, live.current);
    if (!next) return;
    e.preventDefault();
    fly(next, false);
  };
  return { onClickCapture, onDoubleClick, onKeyDown };
}
