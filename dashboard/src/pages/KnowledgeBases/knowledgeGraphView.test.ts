import { describe, expect, it } from "vitest";

import {
  centerOn,
  entityType,
  fitView,
  IDENTITY_VIEW,
  MAX_SCALE,
  MIN_SCALE,
  placeLabels,
  zoomAt,
} from "./knowledgeGraphView";

describe("zoomAt", () => {
  it("keeps the point under the cursor in place", () => {
    const at = { x: 300, y: 200 };
    const view = zoomAt({ x: 40, y: -20, scale: 1.2 }, 1.5, at);
    // The canvas point that was under the cursor before the zoom…
    const before = { x: (at.x - 40) / 1.2, y: (at.y + 20) / 1.2 };
    // …is still drawn at the cursor after it.
    expect(before.x * view.scale + view.x).toBeCloseTo(at.x);
    expect(before.y * view.scale + view.y).toBeCloseTo(at.y);
  });

  it("stays within the zoom limits", () => {
    expect(zoomAt(IDENTITY_VIEW, 100, { x: 0, y: 0 }).scale).toBe(MAX_SCALE);
    expect(zoomAt(IDENTITY_VIEW, 0.001, { x: 0, y: 0 }).scale).toBe(MIN_SCALE);
  });
});

describe("centerOn", () => {
  it("draws the point in the middle of the canvas", () => {
    const view = centerOn({ x: 100, y: 50 }, 2, 800, 600);
    expect(100 * view.scale + view.x).toBe(400);
    expect(50 * view.scale + view.y).toBe(300);
  });
});

describe("fitView", () => {
  it("brings points that were dragged off the canvas back into view", () => {
    const points = [
      { x: -300, y: 100 },
      { x: 900, y: 500 },
    ];
    const view = fitView(points, 800, 600, 50);
    for (const point of points) {
      const x = point.x * view.scale + view.x;
      const y = point.y * view.scale + view.y;
      expect(x).toBeGreaterThanOrEqual(50 - 1e-9);
      expect(x).toBeLessThanOrEqual(750 + 1e-9);
      expect(y).toBeGreaterThanOrEqual(50 - 1e-9);
      expect(y).toBeLessThanOrEqual(550 + 1e-9);
    }
  });

  it("does not blow a small graph up past its drawn size", () => {
    const view = fitView(
      [
        { x: 390, y: 290 },
        { x: 410, y: 310 },
      ],
      800,
      600,
    );
    expect(view.scale).toBe(1);
    expect(400 * view.scale + view.x).toBe(400);
  });

  it("returns the identity view when there is nothing to fit", () => {
    expect(fitView([], 800, 600)).toEqual(IDENTITY_VIEW);
  });
});

describe("placeLabels", () => {
  it("drops a label that would overlap one placed before it", () => {
    const shown = placeLabels(
      [
        { id: "hub", x: 100, y: 100, text: "数据中台" },
        { id: "near", x: 110, y: 104, text: "向量检索" },
        { id: "far", x: 400, y: 100, text: "知识图谱" },
      ],
      12,
    );
    expect([...shown]).toEqual(["hub", "far"]);
  });

  it("always places a forced label and lets later calls fit around it", () => {
    const placed: Parameters<typeof placeLabels>[2] = [];
    placeLabels([{ id: "a", x: 100, y: 100, text: "Alpha" }], 12, placed);
    const forced = placeLabels(
      [{ id: "b", x: 102, y: 100, text: "Beta", force: true }],
      12,
      placed,
    );
    const later = placeLabels(
      [{ id: "c", x: 104, y: 100, text: "Gamma" }],
      12,
      placed,
    );
    expect(forced.has("b")).toBe(true);
    expect(later.size).toBe(0);
  });

  it("fits more labels as they get smaller (zooming in)", () => {
    const candidates = [
      { id: "a", x: 100, y: 100, text: "合规部" },
      { id: "b", x: 100, y: 116, text: "法务部" },
    ];
    expect(placeLabels(candidates, 12).size).toBe(1);
    expect(placeLabels(candidates, 12 / 2).size).toBe(2);
  });
});

describe("entityType", () => {
  it("files unknown types under other", () => {
    expect(entityType("person")).toBe("person");
    expect(entityType("spaceship")).toBe("other");
    expect(entityType("")).toBe("other");
  });
});
