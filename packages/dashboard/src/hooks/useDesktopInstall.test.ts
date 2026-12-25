import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cancelDesktopInstall,
  resetDesktopInstall,
  startDesktopInstall,
  useDesktopInstall,
} from "./useDesktopInstall";

const mockApi = vi.hoisted(() => ({
  onLog: null as ((line: string) => void) | null,
  onDone: null as ((success: boolean) => void) | null,
  lastController: null as AbortController | null,
  installDesktop: vi.fn(),
}));

vi.mock("../api/modules/desktop", () => ({
  desktopApi: {
    installDesktop: (
      onLog: (line: string) => void,
      onDone: (success: boolean) => void,
    ) => {
      mockApi.installDesktop(onLog, onDone);
      mockApi.onLog = onLog;
      mockApi.onDone = onDone;
      const controller = new AbortController();
      mockApi.lastController = controller;
      return controller;
    },
  },
}));

afterEach(() => {
  cancelDesktopInstall();
  mockApi.onLog = null;
  mockApi.onDone = null;
  mockApi.lastController = null;
  mockApi.installDesktop.mockClear();
});

describe("useDesktopInstall", () => {
  it("驱动安装状态流转并持续追加日志", () => {
    const { result } = renderHook(() => useDesktopInstall());
    expect(result.current).toEqual({ phase: "idle", logs: [] });

    act(() => {
      startDesktopInstall();
    });
    expect(result.current).toEqual({ phase: "installing", logs: [] });
    expect(mockApi.installDesktop).toHaveBeenCalledOnce();

    // 安装中重复触发应被忽略
    act(() => {
      startDesktopInstall();
    });
    expect(mockApi.installDesktop).toHaveBeenCalledOnce();

    // 安装中调用 reset 不应打断
    act(() => {
      resetDesktopInstall();
    });
    expect(result.current.phase).toBe("installing");

    act(() => {
      mockApi.onLog?.("step 1");
      mockApi.onLog?.("step 2");
    });
    expect(result.current.logs).toEqual(["step 1", "step 2"]);

    act(() => {
      mockApi.onDone?.(true);
    });
    expect(result.current).toEqual({
      phase: "install_success",
      logs: ["step 1", "step 2"],
    });

    act(() => {
      resetDesktopInstall();
    });
    expect(result.current).toEqual({ phase: "idle", logs: [] });
  });

  it("安装失败时切换到 install_failed，取消时中止请求并回到 idle", () => {
    const { result } = renderHook(() => useDesktopInstall());

    act(() => {
      startDesktopInstall();
      mockApi.onLog?.("error line");
      mockApi.onDone?.(false);
    });
    expect(result.current).toEqual({
      phase: "install_failed",
      logs: ["error line"],
    });

    act(() => {
      startDesktopInstall();
    });
    const controller = mockApi.lastController;
    expect(controller?.signal.aborted).toBe(false);

    act(() => {
      cancelDesktopInstall();
    });
    expect(controller?.signal.aborted).toBe(true);
    expect(result.current).toEqual({ phase: "idle", logs: [] });
  });
});
