import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useWindowFullscreen } from "./useWindowFullscreen";

const mockState = vi.hoisted(() => ({
  hasBridge: false,
  listener: null as ((fullscreen: boolean) => void) | null,
  unsubscribe: vi.fn(),
}));

vi.mock("../utils/desktopBridge", () => ({
  getDesktopBridge: () =>
    mockState.hasBridge
      ? {
          onWindowFullscreenChange: (cb: (fullscreen: boolean) => void) => {
            mockState.listener = cb;
            return mockState.unsubscribe;
          },
        }
      : null,
}));

afterEach(() => {
  mockState.hasBridge = false;
  mockState.listener = null;
  mockState.unsubscribe.mockClear();
});

describe("useWindowFullscreen", () => {
  it("无桌面桥接时始终返回 false", () => {
    const { result } = renderHook(() => useWindowFullscreen());
    expect(result.current).toBe(false);
  });

  it("订阅全屏事件并在卸载时取消订阅", () => {
    mockState.hasBridge = true;
    const { result, unmount } = renderHook(() => useWindowFullscreen());

    expect(result.current).toBe(false);
    act(() => {
      mockState.listener?.(true);
    });
    expect(result.current).toBe(true);

    act(() => {
      mockState.listener?.(false);
    });
    expect(result.current).toBe(false);

    unmount();
    expect(mockState.unsubscribe).toHaveBeenCalledOnce();
  });
});
