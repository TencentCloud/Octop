import { describe, expect, it } from "vitest";
import { placeTopicLabels } from "./atlasTopicLabels";

describe("topic labels at map scale", () => {
  it("labels all 35 visible topics across the viewport including the edges", () => {
    const points = Array.from({ length: 35 }, (_, id) => ({
      id,
      x: (id % 7) * 143,
      y: Math.floor(id / 7) * 81,
    }));
    const labels = placeTopicLabels(
      [...points, { id: 35, x: -5, y: 40 }],
      860,
      325,
    );
    expect(labels).toHaveLength(35);
    expect(
      labels.flatMap((label) => label.topics).sort((a, b) => a.id - b.id),
    ).toEqual(points);
    expect(
      labels.every(
        (label) =>
          label.x >= label.width / 2 &&
          label.x + label.width / 2 <= 860 &&
          label.y >= 13 &&
          label.y + 13 <= 325,
      ),
    ).toBe(true);
    for (const [i, label] of labels.entries()) {
      expect(
        labels
          .slice(i + 1)
          .every(
            (other) =>
              Math.abs(other.x - label.x) >= (other.width + label.width) / 2 ||
              Math.abs(other.y - label.y) >= 26,
          ),
      ).toBe(true);
    }
  });
  it("offsets neighbors and keeps every topic accessible when a small area fills up", () => {
    const points = Array.from({ length: 100 }, (_, id) => ({
      id,
      x: 93 + (id % 4),
      y: 102,
    }));
    const labels = placeTopicLabels(points, 265, 201);
    expect(labels.length).toBeGreaterThan(1);
    expect(labels.some((label) => label.topics.length > 1)).toBe(true);
    expect(
      labels
        .flatMap((label) => label.topics.map((t) => t.id))
        .sort((a, b) => a - b),
    ).toEqual(points.map((p) => p.id));
  });
});
