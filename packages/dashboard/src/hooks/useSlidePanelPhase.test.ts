import { act, renderHook } from "@testing-library/react";
import type { AnimationEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SLIDE_PANEL_ENTER_MS,
  SLIDE_PANEL_EXIT_MS,
  useSlidePanelPhase,
} from "./useSlidePanelPhase";

function makeAnimationEvent(sameTarget: boolean): AnimationEvent<HTMLElement> {
  const currentTarget = document.createElement("div");
  const target = sameTarget ? currentTarget : document.createElement("span");
  return {
    target,
    currentTarget,
  } as unknown as AnimationEvent<HTMLElement>;
}

describe("useSlidePanelPhase", () => {
  const originalMatchMedia = window.matchMedia;

  const setReducedMotion = (matches: boolean) => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)" ? matches : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    setReducedMotion(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    window.matchMedia = originalMatchMedia;
  });

  it("does not animate on initial mount when open or closed", () => {
    const openHook = renderHook(() => useSlidePanelPhase(true));
    expect(openHook.result.current.phase).toBe("open");
    expect(openHook.result.current.isMounted).toBe(true);
    expect(openHook.result.current.isOpening).toBe(false);

    const closedHook = renderHook(() => useSlidePanelPhase(false));
    expect(closedHook.result.current.phase).toBe("closed");
    expect(closedHook.result.current.isMounted).toBe(false);
    expect(closedHook.result.current.isClosing).toBe(false);
  });

  it("transitions through opening/open and closing/closed via onAnimationEnd while ignoring bubbled child events", () => {
    const { result, rerender } = renderHook(
      ({ open }: { open: boolean }) => useSlidePanelPhase(open),
      { initialProps: { open: false } },
    );

    rerender({ open: true });
    expect(result.current.phase).toBe("opening");
    expect(result.current.isMounted).toBe(true);
    expect(result.current.isOpening).toBe(true);

    // Bubbled event from a child must be ignored.
    act(() => {
      result.current.onAnimationEnd(makeAnimationEvent(false));
    });
    expect(result.current.phase).toBe("opening");

    act(() => {
      result.current.onAnimationEnd(makeAnimationEvent(true));
    });
    expect(result.current.phase).toBe("open");
    expect(result.current.isOpening).toBe(false);

    rerender({ open: false });
    expect(result.current.phase).toBe("closing");
    expect(result.current.isMounted).toBe(true);
    expect(result.current.isClosing).toBe(true);

    act(() => {
      result.current.onAnimationEnd(makeAnimationEvent(false));
    });
    expect(result.current.phase).toBe("closing");

    act(() => {
      result.current.onAnimationEnd(makeAnimationEvent(true));
    });
    expect(result.current.phase).toBe("closed");
    expect(result.current.isMounted).toBe(false);
  });

  it("settles via fallback timeout when animationend does not fire", () => {
    const { result, rerender } = renderHook(
      ({ open }: { open: boolean }) => useSlidePanelPhase(open),
      { initialProps: { open: false } },
    );

    rerender({ open: true });
    expect(result.current.phase).toBe("opening");

    act(() => {
      vi.advanceTimersByTime(SLIDE_PANEL_ENTER_MS + 48);
    });
    expect(result.current.phase).toBe("open");

    rerender({ open: false });
    expect(result.current.phase).toBe("closing");

    act(() => {
      vi.advanceTimersByTime(SLIDE_PANEL_EXIT_MS + 48);
    });
    expect(result.current.phase).toBe("closed");
  });

  it("switches immediately to opening if reopened mid-close", () => {
    const { result, rerender } = renderHook(
      ({ open }: { open: boolean }) => useSlidePanelPhase(open),
      { initialProps: { open: true } },
    );

    rerender({ open: false });
    expect(result.current.phase).toBe("closing");

    rerender({ open: true });
    expect(result.current.phase).toBe("opening");
    expect(result.current.isMounted).toBe(true);
  });

  it("skips animation when enabled is false", () => {
    const { result, rerender } = renderHook(
      ({ open, enabled }: { open: boolean; enabled: boolean }) =>
        useSlidePanelPhase(open, { enabled }),
      { initialProps: { open: false, enabled: false } },
    );

    rerender({ open: true, enabled: false });
    expect(result.current.phase).toBe("open");

    rerender({ open: false, enabled: false });
    expect(result.current.phase).toBe("closed");
  });

  it("skips animation when prefers-reduced-motion is reduce", () => {
    setReducedMotion(true);
    const { result, rerender } = renderHook(
      ({ open }: { open: boolean }) => useSlidePanelPhase(open),
      { initialProps: { open: false } },
    );

    rerender({ open: true });
    expect(result.current.phase).toBe("open");

    rerender({ open: false });
    expect(result.current.phase).toBe("closed");
  });
});
