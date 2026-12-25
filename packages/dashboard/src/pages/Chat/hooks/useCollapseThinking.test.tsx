import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  COLLAPSE_THINKING_SOLO_KEY,
  COLLAPSE_THINKING_TEAM_KEY,
  useCollapseThinking,
} from "./useCollapseThinking";

describe("useCollapseThinking", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it("uses false for solo and true for team by default", () => {
    const solo = renderHook(() => useCollapseThinking(false));
    const team = renderHook(() => useCollapseThinking(true));
    expect(solo.result.current[0]).toBe(false);
    expect(team.result.current[0]).toBe(true);
  });

  it("persists toggles and syncs across hook instances in the same tab", () => {
    const first = renderHook(() => useCollapseThinking(false));
    const second = renderHook(() => useCollapseThinking(false));

    act(() => {
      first.result.current[1](true);
    });

    expect(window.localStorage.getItem(COLLAPSE_THINKING_SOLO_KEY)).toBe(
      "true",
    );
    expect(first.result.current[0]).toBe(true);
    expect(second.result.current[0]).toBe(true);
  });

  it("reacts to cross-tab storage events and keeps solo/team keys isolated", () => {
    const solo = renderHook(() => useCollapseThinking(false));
    const team = renderHook(() => useCollapseThinking(true));

    act(() => {
      window.localStorage.setItem(COLLAPSE_THINKING_TEAM_KEY, "false");
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: COLLAPSE_THINKING_TEAM_KEY,
          newValue: "false",
        }),
      );
    });

    expect(team.result.current[0]).toBe(false);
    expect(solo.result.current[0]).toBe(false);
  });
});
