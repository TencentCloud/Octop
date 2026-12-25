import { describe, expect, it } from "vitest";
import {
  formatAxisCount,
  formatDurationMs,
  monotoneAreaPath,
  monotoneCubicPath,
  niceMax,
  sampleAxisTickIndices,
  shortDayLabel,
  shortThreadTag,
} from "./chartMath";

describe("chartMath", () => {
  it("computes monotone cubic spline paths without NaN", () => {
    const pts = [
      { x: 0, y: 100 },
      { x: 50, y: 40 },
      { x: 100, y: 80 },
      { x: 150, y: 20 },
    ];
    const path = monotoneCubicPath(pts);
    expect(path.startsWith("M 0.0 100.0")).toBe(true);
    expect(path).toContain(" C ");
    expect(path).not.toContain("NaN");

    const area = monotoneAreaPath(pts, 120);
    expect(area.endsWith("L 150.0 120.0 L 0.0 120.0 Z")).toBe(true);
  });

  it("handles 0, 1, and 2 points gracefully", () => {
    expect(monotoneCubicPath([])).toBe("");
    expect(monotoneCubicPath([{ x: 10, y: 20 }])).toBe("M 10.0 20.0");
    expect(
      monotoneCubicPath([
        { x: 0, y: 10 },
        { x: 20, y: 30 },
      ]),
    ).toBe("M 0.0 10.0 L 20.0 30.0");
  });

  it("rounds ceilings to clean niceMax values", () => {
    expect(niceMax(0)).toBe(10);
    expect(niceMax(13)).toBe(20);
    expect(niceMax(215)).toBe(250);
    expect(niceMax(4800)).toBe(5000);
    expect(niceMax(7200)).toBe(10000);
  });

  it("samples X-axis tick indices without colliding near the end", () => {
    const idx = sampleAxisTickIndices(30, 7);
    expect(idx[0]).toBe(0);
    expect(idx[idx.length - 1]).toBe(29);
    // Ensure last two ticks are separated by at least 2 indices
    expect(idx[idx.length - 1] - idx[idx.length - 2]).toBeGreaterThanOrEqual(2);
  });

  it("formats day labels and millisecond durations cleanly", () => {
    expect(shortDayLabel("2026-12-02")).toBe("12/02");
    expect(formatDurationMs(null)).toBe("—");
    expect(formatDurationMs(420)).toBe("420ms");
    expect(formatDurationMs(1850)).toBe("1.9s");
    expect(formatDurationMs(134000)).toBe("2m 14s");
  });

  it("formats axis ticks with uniform compact units and short thread tags", () => {
    expect(formatAxisCount(1_000_000, "zh")).toBe("100万");
    expect(formatAxisCount(750_000, "zh")).toBe("75万");
    expect(formatAxisCount(250_000, "en")).toBe("250K");
    expect(formatAxisCount(1_500_000, "en")).toBe("1.5M");
    expect(shortThreadTag("thr_01M2S92YZ30D79JDMN6Y9Y1PCZ")).toBe("#Y1PCZ");
  });
});
