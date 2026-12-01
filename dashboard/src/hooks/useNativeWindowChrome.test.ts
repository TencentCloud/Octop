import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useNativeWindowChrome } from "./useNativeWindowChrome";

const themeState = vi.hoisted(() => ({
  isDark: false,
  preference: "system" as "system" | "light" | "dark",
}));

const applyNativeWindowChrome = vi.hoisted(() => vi.fn());

vi.mock("../context/ThemeContext", () => ({
  useTheme: () => themeState,
}));

vi.mock("../utils/nativeWindowChrome", () => ({
  applyNativeWindowChrome,
}));

afterEach(() => {
  themeState.isDark = false;
  themeState.preference = "system";
  applyNativeWindowChrome.mockClear();
});

describe("useNativeWindowChrome", () => {
  it("挂载及主题切换时将模式与偏好同步到原生窗口控件", () => {
    const { rerender } = renderHook(() => useNativeWindowChrome());
    expect(applyNativeWindowChrome).toHaveBeenCalledWith("light", "system");

    themeState.isDark = true;
    themeState.preference = "dark";
    rerender();
    expect(applyNativeWindowChrome).toHaveBeenLastCalledWith("dark", "dark");
    expect(applyNativeWindowChrome).toHaveBeenCalledTimes(2);
  });
});
