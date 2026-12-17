import { act, render, renderHook } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  useFloating,
  useFloatingPresence,
  type FloatingOptions,
} from "./floating";

function makeRect(
  x: number,
  y: number,
  width: number,
  height: number,
): DOMRect {
  return {
    x,
    y,
    top: y,
    left: x,
    width,
    height,
    right: x + width,
    bottom: y + height,
    toJSON: () => ({}),
  } as DOMRect;
}

function Harness({
  open,
  options,
  anchorRect,
  surfaceRect,
  surfaceOffset,
}: {
  open: boolean;
  options: FloatingOptions;
  anchorRect: DOMRect;
  surfaceRect: DOMRect;
  surfaceOffset?: { width: number; height: number };
}) {
  const anchorRef = useRef<HTMLButtonElement>(null);
  const { surfaceRef, style } = useFloating(anchorRef, open, options);

  return (
    <div>
      <button
        ref={(node) => {
          (anchorRef as { current: HTMLButtonElement | null }).current = node;
          if (node) {
            node.getBoundingClientRect = () => anchorRect;
          }
        }}
        type="button"
      >
        anchor
      </button>
      {open ? (
        <div
          ref={(node) => {
            (surfaceRef as { current: HTMLDivElement | null }).current = node;
            if (node) {
              node.getBoundingClientRect = () => surfaceRect;
              if (surfaceOffset) {
                Object.defineProperty(node, "offsetWidth", {
                  configurable: true,
                  value: surfaceOffset.width,
                });
                Object.defineProperty(node, "offsetHeight", {
                  configurable: true,
                  value: surfaceOffset.height,
                });
              }
            }
          }}
          data-testid="surface"
          style={style}
        >
          popup
        </div>
      ) : null}
    </div>
  );
}

describe("useFloating", () => {
  const origInnerWidth = window.innerWidth;
  const origInnerHeight = window.innerHeight;

  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 1440,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 900,
    });
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: origInnerWidth,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: origInnerHeight,
    });
    vi.restoreAllMocks();
  });

  it("anchors top + alignEnd via bottom and right so height growth does not jump", () => {
    const anchorRect = makeRect(1055, 820, 28, 28);
    const { getByTestId, rerender } = render(
      <Harness
        open
        options={{ placement: "top", offset: 8, alignEnd: true }}
        anchorRect={anchorRect}
        surfaceRect={makeRect(0, 0, 280, 135)}
        surfaceOffset={{ width: 280, height: 135 }}
      />,
    );

    const surface = getByTestId("surface");
    expect(surface.style.bottom).toBe("88px");
    expect(surface.style.top).toBe("");
    expect(surface.style.right).toBe("357px");
    expect(surface.style.left).toBe("");

    // Content finishes loading and grows from 135px to 280px: bottom/right stay locked.
    rerender(
      <Harness
        open
        options={{ placement: "top", offset: 8, alignEnd: true }}
        anchorRect={anchorRect}
        surfaceRect={makeRect(0, 0, 280, 280)}
        surfaceOffset={{ width: 280, height: 280 }}
      />,
    );

    expect(surface.style.bottom).toBe("88px");
    expect(surface.style.top).toBe("");
    expect(surface.style.right).toBe("357px");
    expect(surface.style.left).toBe("");
  });

  it("uses untransformed offsetWidth/offsetHeight instead of scaled getBoundingClientRect", () => {
    const anchorRect = makeRect(20, 820, 28, 28);
    // Simulate `.animate-in` starting at scale(0.97) on a 280x260 surface.
    const { getByTestId } = render(
      <Harness
        open
        options={{ placement: "top", offset: 8, alignEnd: true }}
        anchorRect={anchorRect}
        surfaceRect={makeRect(0, 0, 271.6, 252.2)}
        surfaceOffset={{ width: 280, height: 260 }}
      />,
    );

    // rightEdge (48) - surfaceWidth (280) < margin (8), so it clamps to left=8px.
    const surface = getByTestId("surface");
    expect(surface.style.bottom).toBe("88px");
    expect(surface.style.left).toBe("8px");
    expect(surface.style.right).toBe("");
  });

  it("flips to bottom when top placement does not fit above the anchor", () => {
    const anchorRect = makeRect(500, 40, 28, 28);
    const { getByTestId } = render(
      <Harness
        open
        options={{ placement: "top", offset: 8, alignEnd: true }}
        anchorRect={anchorRect}
        surfaceRect={makeRect(0, 0, 280, 200)}
        surfaceOffset={{ width: 280, height: 200 }}
      />,
    );

    const surface = getByTestId("surface");
    expect(surface.style.top).toBe("76px");
    expect(surface.style.bottom).toBe("");
    expect(surface.style.right).toBe("912px");
  });
});

describe("useFloatingPresence", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation(() => ({
        matches: false,
        media: "",
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("plays enter on a fresh open, then clears animateEnter after enter ms", () => {
    const { result, rerender } = renderHook(
      ({ open }) => useFloatingPresence(open),
      { initialProps: { open: false } },
    );

    expect(result.current.mounted).toBe(false);

    rerender({ open: true });
    expect(result.current.mounted).toBe(true);
    expect(result.current.animateEnter).toBe(true);
    expect(result.current.exiting).toBe(false);

    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(result.current.animateEnter).toBe(false);
    expect(result.current.mounted).toBe(true);
  });

  it("skips re-enter when reopening during exit", () => {
    const { result, rerender } = renderHook(
      ({ open }) => useFloatingPresence(open),
      { initialProps: { open: false } },
    );

    rerender({ open: true });
    act(() => {
      vi.advanceTimersByTime(150);
    });

    rerender({ open: false });
    expect(result.current.exiting).toBe(true);
    expect(result.current.mounted).toBe(true);

    rerender({ open: true });
    expect(result.current.mounted).toBe(true);
    expect(result.current.exiting).toBe(false);
    expect(result.current.animateEnter).toBe(false);
  });

  it("snaps closed without exit when toggled before enter finishes", () => {
    const { result, rerender } = renderHook(
      ({ open }) => useFloatingPresence(open),
      { initialProps: { open: false } },
    );

    rerender({ open: true });
    expect(result.current.animateEnter).toBe(true);

    act(() => {
      vi.advanceTimersByTime(40);
    });
    rerender({ open: false });

    expect(result.current.mounted).toBe(false);
    expect(result.current.exiting).toBe(false);
  });
});
