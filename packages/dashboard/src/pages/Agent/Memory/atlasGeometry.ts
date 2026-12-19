import type {
  AtlasAtomIndex,
  AtlasDraftIndex,
  EntityItem,
} from "@/api/modules/memoryDashboard";
import {
  CARD,
  recordId,
  type AtlasGroup,
  type Box,
  type Point,
} from "./memoryAtlasLayout";

export type Camera = Point & { k: number };
export type Data = { atoms: AtlasAtomIndex[]; topics: EntityItem[] };
export const noCandidates: AtlasDraftIndex[] = [];
export type Offsets = Record<string, Point>;
export const zero = { x: 0, y: 0 };
export const cardKey = (id: string) => "card:" + id;
export const groupKey = (id: string) => "topic:" + id;
export function groupBounds(g: AtlasGroup, offsets: Offsets): Box {
  const shift = offsets[groupKey(g.id)] ?? zero;
  const x = g.x + shift.x,
    y = g.y + shift.y;
  let left = x,
    top = y,
    right = x + g.w,
    bottom = y + g.h;
  for (const card of g.cards) {
    const delta = offsets[cardKey(recordId(card.record))];
    if (!delta) continue;
    const cx = x + card.x + delta.x,
      cy = y + card.y + delta.y;
    left = Math.min(left, cx - CARD.w / 2 - 8);
    right = Math.max(right, cx + CARD.w / 2 + 8);
    top = Math.min(top, cy - CARD.h / 2 - 8);
    bottom = Math.max(bottom, cy + CARD.h / 2 + 8);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}
export function frame(box: Box, w: number, h: number, maxZoom: number): Camera {
  const pad = Math.min(38, w * 0.06),
    k = Math.min(maxZoom, (w - pad * 2) / box.w, (h - pad * 2) / box.h);
  return {
    x: (w - box.w * k) / 2 - box.x * k,
    y: (h - box.h * k) / 2 - box.y * k,
    k,
  };
}
export function about(camera: Camera, point: Point, k: number): Camera {
  return {
    x: point.x - ((point.x - camera.x) * k) / camera.k,
    y: point.y - ((point.y - camera.y) * k) / camera.k,
    k,
  };
}
