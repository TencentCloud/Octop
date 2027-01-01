import { clamp } from "es-toolkit";

/** Persisted expanded navigation-rail width. Absent means the fixed expanded width. */
export const NAV_RAIL_WIDTH_KEY = "octop:nav-rail:width";
export const NAV_WIDTH_MIN = 160;
export const NAV_WIDTH_MAX = 236;
/** Matches the nav rail's width transition so a snap can animate. */
export const NAV_RAIL_SIZE_TRANSITION =
  "width 380ms cubic-bezier(0.22, 1, 0.36, 1), min-width 380ms cubic-bezier(0.22, 1, 0.36, 1)";

export function clampNavWidth(n: number): number {
  return clamp(n, NAV_WIDTH_MIN, NAV_WIDTH_MAX);
}

/** Saved drag width, or null when the rail should use the fixed expanded width. */
export function readNavWidth(): number | null {
  try {
    const raw = localStorage.getItem(NAV_RAIL_WIDTH_KEY);
    if (!raw) return null;
    const n = Number.parseInt(raw, 10);
    if (Number.isFinite(n)) return clampNavWidth(n);
  } catch {
    /* ignore */
  }
  return null;
}

export function writeNavWidth(n: number): void {
  try {
    localStorage.setItem(NAV_RAIL_WIDTH_KEY, String(n));
  } catch {
    /* ignore */
  }
}

/** Icon rail while the drag is narrower than the expanded minimum. */
export function navRailShowsCollapsed(width: number): boolean {
  return width < NAV_WIDTH_MIN;
}

/**
 * Where a nav-edge drag should settle.
 * ``width`` is the expanded width to store; null keeps the saved width.
 * The same cutoff drives the live icon / label switch while dragging.
 */
export function resolveNavEdgeDrag(input: {
  originWidth: number;
  deltaX: number;
}): {
  collapsed: boolean;
  width: number | null;
} {
  const raw = input.originWidth + input.deltaX;
  if (navRailShowsCollapsed(raw)) {
    return { collapsed: true, width: null };
  }
  return { collapsed: false, width: clampNavWidth(raw) };
}

/** Write the rail width during a drag so React does not re-render each move. */
export function applyNavRailWidth(el: HTMLElement | null, width: number): void {
  if (!el) return;
  el.style.width = `${width}px`;
  el.style.minWidth = `max(${width}px, var(--window-controls-inset-start, 0px))`;
}
