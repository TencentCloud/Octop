/** Placement and input checks for the Live Control window. No Electron here. */

import type { Rect } from "../windows/present";

export const LIVE_CONTROL_PATH = "/live-control";

/** Capsule width plus the 16px the page leaves around it for the shadow. */
export const CAPSULE_WIDTH = 480;
const INITIAL_HEIGHT = 128;
const BOTTOM_GAP = 8;

/** Bottom centre of the display the user is on. */
export function initialBounds(workArea: Rect, height = INITIAL_HEIGHT): Rect {
  const width = Math.min(CAPSULE_WIDTH, workArea.width);
  const h = clampHeight(height, workArea);
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: workArea.y + workArea.height - h - BOTTOM_GAP,
    width,
    height: h,
  };
}

/** Grow upwards: the input row stays where the user is looking. */
export function resizedBounds(current: Rect, height: number, workArea: Rect): Rect {
  const h = clampHeight(height, workArea);
  const bottom = current.y + current.height;
  return { ...current, y: Math.max(workArea.y, bottom - h), height: h };
}

function clampHeight(height: number, workArea: Rect): number {
  const wanted = Number.isFinite(height) ? Math.round(height) : INITIAL_HEIGHT;
  return Math.max(64, Math.min(wanted, workArea.height - BOTTOM_GAP));
}

/** A Dashboard path, never another origin. */
export function isDashboardPath(value: unknown): value is string {
  return typeof value === "string" && value.length <= 512 && /^\/(?![/\\])/.test(value);
}

export function isCapsuleUrl(url: string): boolean {
  try {
    return new URL(url).pathname === LIVE_CONTROL_PATH;
  } catch {
    return false;
  }
}
