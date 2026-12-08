import { afterEach, describe, expect, it } from "vitest";
import {
  NAV_RAIL_WIDTH_KEY,
  NAV_WIDTH_MAX,
  NAV_WIDTH_MIN,
  clampNavWidth,
  navRailShowsCollapsed,
  readNavWidth,
  resolveNavEdgeDrag,
  writeNavWidth,
} from "./navRailWidth";

afterEach(() => {
  localStorage.clear();
});

describe("nav rail width", () => {
  it("clamps a drag to the min and max", () => {
    expect(clampNavWidth(80)).toBe(NAV_WIDTH_MIN);
    expect(clampNavWidth(900)).toBe(NAV_WIDTH_MAX);
    expect(clampNavWidth(320)).toBe(320);
  });

  it("uses the fixed width until the user saves a drag", () => {
    expect(readNavWidth()).toBeNull();
    writeNavWidth(300);
    expect(localStorage.getItem(NAV_RAIL_WIDTH_KEY)).toBe("300");
    expect(readNavWidth()).toBe(300);
    localStorage.setItem(NAV_RAIL_WIDTH_KEY, "12");
    expect(readNavWidth()).toBe(NAV_WIDTH_MIN);
  });

  it("collapses as soon as the drag goes below the minimum", () => {
    expect(navRailShowsCollapsed(NAV_WIDTH_MIN)).toBe(false);
    expect(navRailShowsCollapsed(NAV_WIDTH_MIN - 1)).toBe(true);
    expect(
      resolveNavEdgeDrag({
        originWidth: 240,
        deltaX: -(240 - NAV_WIDTH_MIN),
      }),
    ).toEqual({ collapsed: false, width: NAV_WIDTH_MIN });
    expect(
      resolveNavEdgeDrag({
        originWidth: 240,
        deltaX: -(240 - NAV_WIDTH_MIN) - 1,
      }),
    ).toEqual({ collapsed: true, width: null });
  });

  it("expands a collapsed rail once the drag reaches the minimum", () => {
    expect(
      resolveNavEdgeDrag({
        originWidth: 56,
        deltaX: NAV_WIDTH_MIN - 56 - 1,
      }),
    ).toEqual({ collapsed: true, width: null });
    expect(
      resolveNavEdgeDrag({
        originWidth: 56,
        deltaX: NAV_WIDTH_MIN - 56,
      }),
    ).toEqual({ collapsed: false, width: NAV_WIDTH_MIN });
    expect(
      resolveNavEdgeDrag({
        originWidth: 56,
        deltaX: 200,
      }).width,
    ).toBe(256);
  });
});
