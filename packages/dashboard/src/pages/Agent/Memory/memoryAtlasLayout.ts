import type {
  AtlasAtomIndex,
  AtlasDraftIndex,
  AtomItem,
  CandidateItem,
  EntityItem,
} from "../../../api/modules/memoryDashboard";

export type Point = { x: number; y: number };
export type Box = Point & { w: number; h: number };
export type AtlasRecord = AtomItem | CandidateItem;
export type AtlasIndexRecord = AtlasAtomIndex | AtlasDraftIndex;
export function isCandidate<T extends AtlasIndexRecord>(
  record: T,
): record is Extract<T, { candidate_type: string }> {
  return "candidate_type" in record;
}
export function recordId(record: AtlasIndexRecord) {
  return (isCandidate(record) ? "candidate:" : "atom:") + record.id;
}
export type AtlasScope =
  | "memory"
  | "candidate"
  | "conflict"
  | "all"
  | "history";
export type AtlasLens = "" | "important" | "uncertain";
const unassignedId = "proposal:unassigned";
export const CARD = { w: 202, h: 112 };
export const HUB = { w: 174, h: 48 };
export type AtlasGroup = Box & {
  id: string;
  name: string;
  type: string;
  hub: Point;
  proposed: boolean;
  unassigned: boolean;
  cards: (Point & { record: AtlasIndexRecord; tilt: number })[];
};

// Open on readable cards. A separate fit-to-content camera handles the overview.
export function openingAtlasCamera(
  atlas: { groups: AtlasGroup[]; w: number; h: number },
  viewport: { w: number; h: number },
) {
  const k = 0.82;
  const group = atlas.groups.reduce<AtlasGroup | undefined>(
    (best, item) =>
      item.cards.length > (best?.cards.length ?? 0) ? item : best,
    undefined,
  );
  const card = group?.cards[0];
  if (!group || !card) return undefined;

  function place(
    view: number,
    extent: number,
    hub: number,
    point: number,
    cardSize: number,
  ) {
    if (extent * k <= view) return (view - extent * k) / 2;
    // Include the hub when there is space, keeping the opening card inside the viewport.
    const room = Math.max(0, (view - cardSize * k) / 2 - 12);
    const towardHub = Math.max(-room, Math.min(room, ((hub - point) * k) / 2));
    const offset = view / 2 - point * k - towardHub;
    return Math.max(view - extent * k, Math.min(0, offset));
  }

  return {
    k,
    x: place(
      viewport.w,
      atlas.w,
      group.x + group.hub.x,
      group.x + card.x,
      CARD.w,
    ),
    y: place(
      viewport.h,
      atlas.h,
      group.y + group.hub.y,
      group.y + card.y,
      CARD.h,
    ),
  };
}

export async function readAtlasPages<T extends { id: string }>(
  load: (offset: number) => Promise<{ items: T[]; has_more: boolean }>,
  active: () => boolean,
) {
  const items = new Map<string, T>();
  let offset = 0;
  while (active()) {
    const result = await load(offset);
    if (!active()) break;
    const before = items.size;
    for (const item of result.items) items.set(item.id, item);
    if (!result.has_more) break;
    if (items.size === before) throw new Error("Memory page did not advance");
    offset += result.items.length;
  }
  return Array.from(items.values());
}

function cardPositions(n: number) {
  const points: Point[] = [];
  // Expand outward in hexagonal rings. Even a partly filled ring is balanced around the topic.
  for (let ring = 1; points.length < n; ring++) {
    const slots: Point[] = [];
    let q = ring,
      r = 0;
    for (const [dq, dr] of [
      [0, -1],
      [-1, 0],
      [-1, 1],
      [0, 1],
      [1, 0],
      [1, -1],
    ]) {
      for (let side = 0; side < ring; side++) {
        slots.push({ x: (q + r * 0.5) * 224, y: r * 139 });
        q += dq;
        r += dr;
      }
    }
    const count = Math.min(slots.length, n - points.length);
    for (let i = 0; i < count; i++)
      points.push(slots[Math.floor((i * slots.length) / count)]);
  }
  return points;
}

export function layoutAtlas(
  entities: EntityItem[],
  atoms: AtlasAtomIndex[],
  query: string,
  type: string,
  aspect: number,
  unknown: string,
  {
    candidates = [],
    scope = "memory",
    lens = "",
    unassignedName = unknown,
    matches,
  }: {
    candidates?: AtlasDraftIndex[];
    matches?: ReadonlySet<string>;
    scope?: AtlasScope;
    lens?: AtlasLens;
    unassignedName?: string;
  } = {},
) {
  const topics = new Map(entities.map((topic) => [topic.id, topic]));
  const grouped = new Map<string, AtlasIndexRecord[]>();
  const proposals = new Map<string, { name: string; type: string }>();
  const lineage = new Map(
    atoms
      .filter((a) => a.candidate_id && a.entity_id)
      .map((a) => [a.candidate_id, a.entity_id]),
  );
  const needle = query.trim().toLocaleLowerCase();
  const records =
    scope === "memory"
      ? atoms
      : scope === "all" || scope === "history"
        ? [...atoms, ...candidates]
        : candidates;
  for (const record of records) {
    const draft = isCandidate(record);
    const resolved =
      draft && (record.status === "promoted" || record.status === "rejected");
    if (scope !== "history" && resolved) continue;
    if (
      (lens === "important" && record.importance !== "high") ||
      (lens === "uncertain" && record.confidence !== "low")
    )
      continue;
    if (
      scope === "conflict" &&
      !(
        draft &&
        (record.status === "conflict" ||
          record.candidate_type === "ConflictCandidate")
      )
    )
      continue;
    let entityId =
      (draft
        ? record.target_entity_id || lineage.get(record.id)
        : record.entity_id) ?? "";
    if (draft && !entityId) {
      const subject = record.subject_name?.trim() ?? "";
      if (!subject) {
        entityId = unassignedId;
      } else {
        entityId =
          "proposal:" + JSON.stringify([record.subject_entity_type, subject]);
        proposals.set(entityId, {
          name: subject,
          type: record.subject_entity_type,
        });
      }
    }
    const topic = topics.get(entityId),
      proposal = proposals.get(entityId);
    const groupType =
      topic?.entity_type ?? (draft ? record.subject_entity_type : undefined);
    if (type && groupType !== type) continue;
    if (
      needle &&
      !matches?.has(recordId(record)) &&
      ![
        topic?.canonical_name,
        entityId === unassignedId ? unassignedName : proposal?.name,
        ...(topic?.aliases ?? []),
        draft ? record.subject_name : undefined,
      ].some((v) => v?.toLocaleLowerCase().includes(needle))
    )
      continue;
    const group = grouped.get(entityId);
    if (group) group.push(record);
    else grouped.set(entityId, [record]);
  }
  // Include known topics that have no cards, while leaving unrelated topics out of search results.
  for (const topic of entities) {
    if (
      scope === "all" &&
      !lens &&
      !needle &&
      !topic.atom_count &&
      (!type || type === topic.entity_type) &&
      !grouped.has(topic.id)
    )
      grouped.set(topic.id, []);
  }
  const groups: AtlasGroup[] = Array.from(grouped, ([id, items]) => {
    const points = cardPositions(items.length);
    let x0 = -HUB.w / 2 - 10,
      y0 = -HUB.h / 2 - 10,
      x1 = -x0,
      y1 = -y0;
    for (const { x, y } of points) {
      x0 = Math.min(x0, x - CARD.w / 2 - 7);
      x1 = Math.max(x1, x + CARD.w / 2 + 7);
      y0 = Math.min(y0, y - CARD.h / 2 - 7);
      y1 = Math.max(y1, y + CARD.h / 2 + 7);
    }
    const hub = { x: -x0, y: -y0 };
    return {
      id,
      name:
        topics.get(id)?.canonical_name ||
        (id === unassignedId ? unassignedName : proposals.get(id)?.name) ||
        id ||
        unknown,
      proposed: proposals.has(id) || id === unassignedId,
      unassigned: id === unassignedId,
      type: topics.get(id)?.entity_type || proposals.get(id)?.type || "",
      x: 0,
      y: 0,
      w: x1 - x0,
      h: y1 - y0,
      hub,
      cards: items.map((record, i) => ({
        record,
        x: hub.x + points[i].x,
        y: hub.y + points[i].y,
        tilt: (((i * 7 + id.length) % 9) - 4) * 0.85,
      })),
    };
  }).sort((a, b) => b.h - a.h || b.w - a.w || a.id.localeCompare(b.id));
  const gutter = 38;
  const target = Math.sqrt(
    groups.reduce((area, g) => area + (g.w + gutter) * (g.h + gutter), 0) *
      aspect,
  );
  // Fill gaps beside tall topic clusters, then choose the arrangement that best fits this viewport.
  let bestScore = Infinity;
  let best = {
    groups,
    w: 1,
    h: 1,
    count: groups.reduce((n, g) => n + g.cards.length, 0),
  };
  const widest = groups.reduce((max, g) => Math.max(max, g.w + gutter), 1);
  for (const factor of [0.88, 1, 1.16, 1.36]) {
    const width = Math.max(widest, target * factor),
      step = Math.max(16, width / 72);
    const heights = Array<number>(Math.ceil(width / step)).fill(0);
    let usedW = 0,
      usedH = 0;
    const packed = groups.map((g) => {
      const span = Math.min(heights.length, Math.ceil((g.w + gutter) / step));
      let col = 0,
        y = Infinity;
      for (let left = 0; left <= heights.length - span; left++) {
        const floor = Math.max(...heights.slice(left, left + span));
        if (floor < y) {
          col = left;
          y = floor;
          if (!y) break;
        }
      }
      const x = col * step;
      heights.fill(y + g.h + gutter, col, col + span);
      usedW = Math.max(usedW, x + g.w);
      usedH = Math.max(usedH, y + g.h);
      return { ...g, x, y };
    });
    const score = Math.max(usedW / aspect, usedH);
    if (score < bestScore) {
      bestScore = score;
      best = {
        ...best,
        groups: packed,
        w: Math.max(1, usedW),
        h: Math.max(1, usedH),
      };
    }
  }
  return best;
}
