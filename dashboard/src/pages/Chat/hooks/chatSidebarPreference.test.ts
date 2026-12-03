import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHAT_SIDEBAR_KEY } from "./useChatSidebarState";

async function freshSidebarHook() {
  vi.resetModules();
  const mod = await import("./useChatSidebarState");
  return renderHook(() => mod.useChatSidebarOpen());
}

describe("chat sidebar preference", () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    localStorage.setItem(CHAT_SIDEBAR_KEY, "true");
  });

  afterEach(() => {
    window.innerWidth = originalWidth;
    localStorage.removeItem(CHAT_SIDEBAR_KEY);
  });

  it("keeps the saved preference when the mobile drawer closes", async () => {
    window.innerWidth = 500;
    const { result } = await freshSidebarHook();
    expect(result.current[0]).toBe(false);

    act(() => result.current[1](true));
    act(() => result.current[1](false));

    expect(result.current[0]).toBe(false);
    expect(localStorage.getItem(CHAT_SIDEBAR_KEY)).toBe("true");
  });

  it("saves the preference when toggled on desktop", async () => {
    window.innerWidth = 1400;
    const { result } = await freshSidebarHook();

    act(() => result.current[1](false));

    expect(result.current[0]).toBe(false);
    expect(localStorage.getItem(CHAT_SIDEBAR_KEY)).toBe("false");
  });
});
