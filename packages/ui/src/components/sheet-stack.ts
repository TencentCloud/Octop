import { useId, useLayoutEffect, useRef } from "react";

/**
 * Stacks side sheets so a sheet opened on top of another one never fully
 * covers it: every sheet underneath is pushed out just far enough that a
 * `peek` strip of it stays visible beside the sheet above, and each sheet
 * above is capped so the strips always fit on screen.
 *
 * Tracking is global (not Base UI's `--nested-dialogs`), so sibling sheets
 * that are not nested in the React tree stack the same way as nested ones.
 */

export type StackSide = "left" | "right";

interface StackEntry {
  id: string;
  side: StackSide;
  el: HTMLElement | null;
}

const OFFSET_VAR = "--octop-sheet-offset";
const DEPTH_ATTR = "data-sheet-depth";
const CAP_VAR = "--octop-sheet-cap";
const MOBILE_QUERY = 640;

let stack: StackEntry[] = [];
let resizeObserver: ResizeObserver | null = null;
let windowBound = false;
let frame = 0;

/** Width of the strip left visible for each sheet underneath. */
export function sheetPeek(): number {
  if (typeof window === "undefined") return 64;
  return window.innerWidth < MOBILE_QUERY ? 16 : 64;
}

function clearEntry(el: HTMLElement | null) {
  if (!el) return;
  el.style.removeProperty(OFFSET_VAR);
  el.style.removeProperty(CAP_VAR);
  el.removeAttribute(DEPTH_ATTR);
}

/**
 * Later-opened sheets are portalled after earlier ones, so document order is
 * the paint order (topmost last). Sorting by it keeps the stack stable even
 * when effects re-run out of order (StrictMode, a parent re-rendering after
 * its child).
 */
function compareInDocument(a: StackEntry, b: StackEntry): number {
  // A sheet whose element has not attached yet stays above the others.
  if (!a.el && !b.el) return 0;
  if (!a.el) return 1;
  if (!b.el) return -1;
  if (a.el === b.el) return 0;
  const position = a.el.compareDocumentPosition(b.el);
  // DOCUMENT_POSITION_FOLLOWING (4): b comes after a, so a sits lower.
  if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
  // DOCUMENT_POSITION_PRECEDING (2): b comes before a, so a sits higher.
  if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1;
  return 0;
}

/**
 * Recompute every open sheet's stacking state, top of the stack first:
 * - `data-sheet-depth`: how many same-side sheets sit on top of it (0 = top);
 * - `--octop-sheet-offset`: push that keeps a `peek` strip visible;
 * - `--octop-sheet-cap`: width cap so the sheets underneath keep their strips
 *   on screen (the stylesheet applies it as `max-width`, leaving callers'
 *   inline widths untouched).
 *
 * Applied straight to the DOM rather than through React state: the stack can
 * change during a sibling's commit, and DOM writes are never rolled back by a
 * later render.
 */
export function relayoutSheetStack() {
  const peek = sheetPeek();
  for (const side of ["left", "right"] as const) {
    const group = stack
      .filter((entry) => entry.side === side)
      .sort(compareInDocument);
    // Distance from the screen edge to the inner edge of the sheet above.
    let aboveExtent: number | null = null;
    for (let index = group.length - 1; index >= 0; index -= 1) {
      const { el } = group[index];
      const width = el?.offsetWidth ?? 0;
      const offset: number =
        aboveExtent === null ? 0 : Math.max(0, aboveExtent + peek - width);
      aboveExtent = width + offset;
      if (!el) continue;
      el.style.setProperty(
        OFFSET_VAR,
        `${side === "right" ? -offset : offset}px`,
      );
      // Depth counts the same-side sheets opened on top of this one: the
      // focused top sheet is 0, the one it pushed out is 1, and so on.
      const depth = group.length - 1 - index;

      el.setAttribute(DEPTH_ATTR, String(depth));
      if (depth > 0)
        el.style.setProperty(CAP_VAR, `calc(100vw - ${depth * peek}px)`);
      else el.style.removeProperty(CAP_VAR);
    }
  }
}

function scheduleRelayout() {
  if (typeof window === "undefined") return;
  if (frame) return;
  frame = window.requestAnimationFrame(() => {
    frame = 0;
    relayoutSheetStack();
  });
}

function onWindowResize() {
  scheduleRelayout();
}

function bindWindow() {
  if (typeof window === "undefined") return;
  if (!windowBound) {
    window.addEventListener("resize", onWindowResize);
    windowBound = true;
  }
  if (!resizeObserver && typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => scheduleRelayout());
  }
}

function unbindWindowIfIdle() {
  if (stack.length > 0 || typeof window === "undefined") return;
  if (windowBound) {
    window.removeEventListener("resize", onWindowResize);
    windowBound = false;
  }
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (frame) {
    window.cancelAnimationFrame(frame);
    frame = 0;
  }
}

function register(entry: StackEntry) {
  bindWindow();
  stack = [...stack, entry];
  if (entry.el) resizeObserver?.observe(entry.el);
  relayoutSheetStack();
}

function unregister(id: string) {
  const entry = stack.find((item) => item.id === id);
  if (!entry) return;
  stack = stack.filter((item) => item.id !== id);
  if (entry.el) resizeObserver?.unobserve(entry.el);
  clearEntry(entry.el);
  relayoutSheetStack();
  unbindWindowIfIdle();
}

function attach(id: string, el: HTMLElement | null) {
  const entry = stack.find((item) => item.id === id);
  if (!entry || entry.el === el) return;
  if (entry.el) {
    resizeObserver?.unobserve(entry.el);
    clearEntry(entry.el);
  }
  entry.el = el;
  if (el) resizeObserver?.observe(el);
  relayoutSheetStack();
}

/**
 * Registers an open side sheet in the global stack and returns a ref
 * callback for its popup element. Stacking styles are applied by
 * `relayoutSheetStack`, not through React state.
 */
export function useSheetStack(
  side: StackSide | null,
  open: boolean,
): { ref: (el: HTMLElement | null) => void } {
  const id = `sheet${useId()}`;
  const elRef = useRef<HTMLElement | null>(null);
  const active = open && side !== null;

  useLayoutEffect(() => {
    if (!active || side === null) return undefined;
    register({ id, side, el: elRef.current });
    return () => unregister(id);
  }, [active, id, side]);

  // The popup element can arrive (or be swapped) after the entry registered.
  useLayoutEffect(() => {
    if (active) attach(id, elRef.current);
  });

  // Base UI assigns the popup ref after our layout effects have run, so the
  // element has to be attached from the callback rather than from an effect.
  const refCallback = useRef((el: HTMLElement | null) => {
    elRef.current = el;
    attach(id, el);
  });

  return { ref: refCallback.current };
}

/** Test helper: forget all registered sheets. */
export function resetSheetStackForTests() {
  for (const entry of stack) clearEntry(entry.el);
  stack = [];
  unbindWindowIfIdle();
}
