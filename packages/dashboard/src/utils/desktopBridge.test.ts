import { afterEach, describe, expect, it } from "vitest";

import {
  getDesktopBridge,
  isDesktopShell,
  isLinuxDesktopShell,
  type OctopDesktopBridge,
} from "./desktopBridge";

const fakeBridge = {
  getPlatformInfo: async () => ({
    platform: "linux" as const,
    arch: "x64",
    isDesktop: true as const,
  }),
  openDirectoryPicker: async () => null,
  openFilePicker: async () => null,
  onBackendReady: () => () => {},
  setWindowChrome: () => {},
  clientSettings: {
    get: async () => ({
      launchAtLogin: false,
      closeBehavior: "quit" as const,
      themeBackground: "system" as const,
      stableOnly: true,
    }),
    set: async () => ({
      launchAtLogin: false,
      closeBehavior: "quit" as const,
      themeBackground: "system" as const,
      stableOnly: true,
    }),
  },
  checkForUpdates: async () => ({
    status: "up-to-date" as const,
    currentVersion: "1.0.0",
    latestVersion: null,
    error: null,
  }),
  installUpdate: async () => {},
} satisfies OctopDesktopBridge;

afterEach(() => {
  delete window.octopDesktop;
});

describe("desktopBridge", () => {
  it("浏览器环境无 octopDesktop 桥接对象", () => {
    expect(isDesktopShell()).toBe(false);
    expect(getDesktopBridge()).toBeNull();
    expect(
      isLinuxDesktopShell("Mozilla/5.0 (X11; Linux x86_64) Electron/33.0.0"),
    ).toBe(false);
  });

  it("桌面壳环境返回桥接对象并正确区分 Linux 与非 Linux/Android", () => {
    window.octopDesktop = fakeBridge;

    expect(isDesktopShell()).toBe(true);
    expect(getDesktopBridge()).toBe(fakeBridge);

    expect(
      isLinuxDesktopShell("Mozilla/5.0 (X11; Linux x86_64) Electron/33.0.0"),
    ).toBe(true);
    expect(
      isLinuxDesktopShell(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36",
      ),
    ).toBe(false);
    expect(
      isLinuxDesktopShell(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Electron/33.0.0",
      ),
    ).toBe(false);
    expect(
      isLinuxDesktopShell(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron/33.0.0",
      ),
    ).toBe(false);
  });
});
