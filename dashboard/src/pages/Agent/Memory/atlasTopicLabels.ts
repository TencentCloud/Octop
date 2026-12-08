import type { Point } from "./memoryAtlasLayout";

type Label<T> = Point & { width: number; topics: T[] };

// Reserve one cell per label. Inside its cell the label stays as close to the hub as possible.
export function placeTopicLabels<T extends Point>(
  topics: T[],
  width: number,
  height: number,
) {
  if (width < 8 || height < 28) return [];
  const columns = Math.max(1, Math.floor(width / (width < 500 ? 102 : 130)));
  const rows = Math.max(1, Math.floor(height / 31));
  const cellW = width / columns;
  const cellH = height / rows;
  const labelW = Math.min(124, cellW - 6);
  const halfW = labelW / 2 + 2;
  const halfH = 14;
  const slots = new Map<number, Label<T>>();
  const crowded: T[] = [];

  function position(topic: T, col: number, row: number) {
    const x = Math.max(
      col * cellW + halfW,
      Math.min((col + 1) * cellW - halfW, topic.x),
    );
    const y = Math.max(
      row * cellH + halfH,
      Math.min((row + 1) * cellH - halfH, topic.y),
    );
    return { x, y, width: labelW, topics: [topic] };
  }

  for (const topic of topics) {
    if (topic.x < 0 || topic.x >= width || topic.y < 0 || topic.y >= height)
      continue;
    const col = Math.floor(topic.x / cellW),
      row = Math.floor(topic.y / cellH);
    const slot = row * columns + col;
    if (slots.has(slot)) crowded.push(topic);
    else slots.set(slot, position(topic, col, row));
  }

  // Give nearby empty cells to competing topics. When a neighborhood fills up,
  // its remaining topics share the nearest label and remain individually selectable.
  for (const topic of crowded) {
    const col = Math.floor(topic.x / cellW),
      row = Math.floor(topic.y / cellH);
    let nearestOccupied = slots.get(row * columns + col)!;
    let occupiedDistance = Infinity,
      freeDistance = Infinity,
      freeSlot = -1;
    let freeLabel: Label<T> | undefined;
    for (let r = Math.max(0, row - 2); r <= Math.min(rows - 1, row + 2); r++) {
      for (
        let c = Math.max(0, col - 1);
        c <= Math.min(columns - 1, col + 1);
        c++
      ) {
        const slot = r * columns + c;
        const occupied = slots.get(slot);
        const spot = occupied ?? position(topic, c, r);
        const distance = (spot.x - topic.x) ** 2 + (spot.y - topic.y) ** 2;
        if (occupied && distance < occupiedDistance) {
          nearestOccupied = occupied;
          occupiedDistance = distance;
        } else if (!occupied && distance < freeDistance) {
          freeLabel = spot;
          freeSlot = slot;
          freeDistance = distance;
        }
      }
    }
    if (freeLabel) slots.set(freeSlot, freeLabel);
    else nearestOccupied.topics.push(topic);
  }
  return Array.from(slots.values());
}
