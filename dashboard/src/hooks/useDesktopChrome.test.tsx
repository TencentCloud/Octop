import { act, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DesktopChromeProvider,
  useDesktopChrome,
  useDesktopChromeStyle,
} from "./useDesktopChrome";
import {
  applyDesktopChrome,
  WINDOW_CONTROLS_INSET,
} from "../utils/desktopChrome";

const bridgeState = vi.hoisted(() => ({
  isDesktop: false,
  fullscreenListener: null as ((fullscreen: boolean) => void) | null,
  unsubscribe: vi.fn(),
}));

vi.mock("../utils/desktopBridge", () => ({
  isDesktopShell: () => bridgeState.isDesktop,
  getDesktopBridge: () =>
    bridgeState.isDesktop
      ? {
          onWindowFullscreenChange: (cb: (fullscreen: boolean) => void) => {
            bridgeState.fullscreenListener = cb;
            return bridgeState.unsubscribe;
          },
        }
      : null,
}));

const originalUserAgent = navigator.userAgent;

function setUserAgent(ua: string) {
  Object.defineProperty(window.navigator, "userAgent", {
    value: ua,
    configurable: true,
  });
}

afterEach(() => {
  bridgeState.isDesktop = false;
  bridgeState.fullscreenListener = null;
  bridgeState.unsubscribe.mockClear();
  setUserAgent(originalUserAgent);
  applyDesktopChrome(null, document.documentElement);
});

describe("useDesktopChrome", () => {
  it("浏览器环境返回 null 且不写入桌面 chrome 样式变量", () => {
    const { result } = renderHook(() => useDesktopChrome());

    expect(result.current).toBeNull();
    expect(document.documentElement.dataset.octopDesktopChrome).toBeUndefined();
  });

  it("macOS 桌面壳写入 start inset，进入全屏后清零并在卸载时取消订阅", () => {
    bridgeState.isDesktop = true;
    setUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)");

    const { result, unmount } = renderHook(() => useDesktopChrome());

    expect(result.current).toBe("mac");
    expect(document.documentElement.dataset.octopDesktopChrome).toBe("mac");
    expect(
      document.documentElement.style.getPropertyValue(
        "--window-controls-inset-start",
      ),
    ).toBe(`${WINDOW_CONTROLS_INSET.mac}px`);
    expect(
      document.documentElement.style.getPropertyValue(
        "--window-controls-inset-end",
      ),
    ).toBe("0px");

    act(() => {
      bridgeState.fullscreenListener?.(true);
    });
    expect(
      document.documentElement.style.getPropertyValue(
        "--window-controls-inset-start",
      ),
    ).toBe("0px");

    act(() => {
      bridgeState.fullscreenListener?.(false);
    });
    expect(
      document.documentElement.style.getPropertyValue(
        "--window-controls-inset-start",
      ),
    ).toBe(`${WINDOW_CONTROLS_INSET.mac}px`);

    unmount();
    expect(bridgeState.unsubscribe).toHaveBeenCalledOnce();
  });

  it("Windows 桌面壳写入 end inset", () => {
    bridgeState.isDesktop = true;
    setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");

    const { result } = renderHook(() => useDesktopChrome());

    expect(result.current).toBe("windows");
    expect(document.documentElement.dataset.octopDesktopChrome).toBe("windows");
    expect(
      document.documentElement.style.getPropertyValue(
        "--window-controls-inset-end",
      ),
    ).toBe(`${WINDOW_CONTROLS_INSET.windows}px`);
  });

  it("DesktopChromeProvider 向子树提供 chrome 样式", () => {
    function Consumer() {
      const chrome = useDesktopChromeStyle();
      return <span data-testid="chrome">{chrome ?? "none"}</span>;
    }

    render(
      <DesktopChromeProvider value="mac">
        <Consumer />
      </DesktopChromeProvider>,
    );
    expect(screen.getByTestId("chrome")).toHaveTextContent("mac");
  });
});
