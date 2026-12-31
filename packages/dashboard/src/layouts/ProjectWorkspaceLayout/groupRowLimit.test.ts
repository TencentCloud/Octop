import { describe, expect, it } from "vitest";
import {
  SIDEBAR_GROUP_MIN_HIDDEN,
  SIDEBAR_GROUP_VISIBLE_LIMIT,
  computeGroupRowLimit,
  shouldRevealActiveThread,
} from "./groupRowLimit";

interface Row {
  id: string;
  pinned?: boolean;
  running?: boolean;
  awaiting?: boolean;
  draft?: boolean;
}

function makeRows(
  count: number,
  overrides: Record<number, Partial<Row>> = {},
): Row[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `r-${idx + 1}`,
    ...overrides[idx],
  }));
}

const isPersistent = (row: Row) =>
  Boolean(row.pinned || row.running || row.awaiting || row.draft);
const getId = (row: Row) => row.id;

describe("groupRowLimit", () => {
  it("exposes default thresholds 5 and 2", () => {
    expect(SIDEBAR_GROUP_VISIBLE_LIMIT).toBe(5);
    expect(SIDEBAR_GROUP_MIN_HIDDEN).toBe(2);
  });

  it("case 1: shows all 6 idle rows without button (n=1 < 2)", () => {
    const rows = makeRows(6);
    const res = computeGroupRowLimit(rows, {
      getId,
      isPersistentKeep: isPersistent,
    });
    expect(res.visibleItems).toHaveLength(6);
    expect(res.hiddenCount).toBe(0);
    expect(res.collapsible).toBe(false);
  });

  it("case 2: folds 7 idle rows to 5 visible + n=2", () => {
    const rows = makeRows(7);
    const res = computeGroupRowLimit(rows, {
      getId,
      isPersistentKeep: isPersistent,
    });
    expect(res.visibleItems.map((r) => r.id)).toEqual([
      "r-1",
      "r-2",
      "r-3",
      "r-4",
      "r-5",
    ]);
    expect(res.hiddenCount).toBe(2);
    expect(res.collapsible).toBe(true);
    expect(res.isExpanded).toBe(false);
  });

  it("case 3: keeps 1 running row in tail of 9 rows (6 visible, n=3)", () => {
    const rows = makeRows(9, { 7: { running: true } });
    const res = computeGroupRowLimit(rows, {
      getId,
      isPersistentKeep: isPersistent,
    });
    expect(res.visibleItems.map((r) => r.id)).toEqual([
      "r-1",
      "r-2",
      "r-3",
      "r-4",
      "r-5",
      "r-8",
    ]);
    expect(res.hiddenCount).toBe(3);
    expect(res.collapsible).toBe(true);
  });

  it("keeps pinned, awaiting, and draft rows past the limit", () => {
    const rows = makeRows(10, {
      5: { pinned: true },
      6: { awaiting: true },
      8: { draft: true },
    });
    const res = computeGroupRowLimit(rows, {
      getId,
      isPersistentKeep: isPersistent,
    });
    expect(res.visibleItems.map((r) => r.id)).toEqual([
      "r-1",
      "r-2",
      "r-3",
      "r-4",
      "r-5",
      "r-6",
      "r-7",
      "r-9",
    ]);
    expect(res.hiddenCount).toBe(2);
    expect(res.collapsible).toBe(true);
  });

  it("case 4: shows all 7 rows when both tail rows are persistent keep", () => {
    const rows = makeRows(7, { 5: { pinned: true }, 6: { running: true } });
    const res = computeGroupRowLimit(rows, {
      getId,
      isPersistentKeep: isPersistent,
    });
    expect(res.visibleItems).toHaveLength(7);
    expect(res.hiddenCount).toBe(0);
    expect(res.collapsible).toBe(false);
  });

  it("case 5: disables truncation when filterActive is true", () => {
    const rows = makeRows(10);
    const res = computeGroupRowLimit(rows, {
      filterActive: true,
      getId,
      isPersistentKeep: isPersistent,
    });
    expect(res.visibleItems).toHaveLength(10);
    expect(res.hiddenCount).toBe(0);
    expect(res.collapsible).toBe(false);
  });

  it("case 6: expanded state shows all rows and reports collapsible=true", () => {
    const rows = makeRows(7);
    const res = computeGroupRowLimit(rows, {
      expanded: true,
      getId,
      isPersistentKeep: isPersistent,
    });
    expect(res.visibleItems).toHaveLength(7);
    expect(res.hiddenCount).toBe(2);
    expect(res.collapsible).toBe(true);
    expect(res.isExpanded).toBe(true);
  });

  it("case 7 / FR-7: keeps collapse button clickable when active thread is in tail and honors ignoreActiveKeep", () => {
    const rows = makeRows(7);

    expect(
      shouldRevealActiveThread(rows, {
        activeThreadId: "r-7",
        getId,
        isPersistentKeep: isPersistent,
      }),
    ).toBe(true);

    // When expanded, active thread is excluded from persistent keep so collapse stays available
    const expanded = computeGroupRowLimit(rows, {
      expanded: true,
      activeThreadId: "r-7",
      getId,
      isPersistentKeep: isPersistent,
    });
    expect(expanded.collapsible).toBe(true);
    expect(expanded.isExpanded).toBe(true);
    expect(expanded.activeInCollapsibleTail).toBe(true);

    // After explicit collapse, ignoreActiveKeep hides r-7 along with r-6
    const collapsed = computeGroupRowLimit(rows, {
      expanded: false,
      activeThreadId: "r-7",
      ignoreActiveKeep: true,
      getId,
      isPersistentKeep: isPersistent,
    });
    expect(collapsed.visibleItems.map((r) => r.id)).toEqual([
      "r-1",
      "r-2",
      "r-3",
      "r-4",
      "r-5",
    ]);
    expect(collapsed.hiddenCount).toBe(2);
    expect(collapsed.collapsible).toBe(true);
  });

  it("does not trigger auto-reveal for active thread within first 5 rows or already persistent", () => {
    const rows = makeRows(8, { 6: { running: true } });
    expect(
      shouldRevealActiveThread(rows, {
        activeThreadId: "r-3",
        getId,
        isPersistentKeep: isPersistent,
      }),
    ).toBe(false);
    expect(
      shouldRevealActiveThread(rows, {
        activeThreadId: "r-7",
        getId,
        isPersistentKeep: isPersistent,
      }),
    ).toBe(false);
  });

  it("supports custom visibleLimit and minHidden overrides", () => {
    const rows = makeRows(6);
    const res = computeGroupRowLimit(rows, {
      visibleLimit: 3,
      minHidden: 3,
      getId,
      isPersistentKeep: isPersistent,
    });
    expect(res.visibleItems).toHaveLength(3);
    expect(res.hiddenCount).toBe(3);
    expect(res.collapsible).toBe(true);
  });
});
