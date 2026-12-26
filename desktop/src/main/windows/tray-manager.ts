import { app, Menu, nativeImage, Tray, type NativeImage } from "electron";
import { existsSync } from "node:fs";

import { desktopLog } from "../log/desktop-log";
import {
  shouldInstallSystemTray,
  trayExecutableFallback,
  trayIconCandidates,
  trayIconImagePath,
  trayMenuLabels,
} from "./tray";

export interface TrayManager {
  install: () => Promise<void>;
  destroy: () => void;
  refreshIcon: () => void;
  setCustomIcon: (icon: NativeImage | null) => void;
  isReady: () => boolean;
}

/**
 * The bundled ico first. `createFromPath` cannot read an icon out of an exe,
 * so a packaged build with no loose ico uses the Shell icon instead.
 */
async function loadTrayIcon(candidates: readonly string[]): Promise<NativeImage | null> {
  const imagePath = trayIconImagePath(candidates, existsSync);
  if (imagePath) {
    const loaded = nativeImage.createFromPath(imagePath);
    if (!loaded.isEmpty()) return loaded;
    desktopLog().warn(`tray icon unreadable: ${imagePath}`);
  }
  const executable = trayExecutableFallback(candidates);
  if (!executable) return null;
  try {
    const icon = await app.getFileIcon(executable, { size: "small" });
    return icon.isEmpty() ? null : icon;
  } catch (err) {
    desktopLog().warn(
      `tray icon from executable failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

export function createTrayManager(options: {
  resourcesRoot: () => string;
  onReveal: () => void;
  onLiveControl: () => void;
}): TrayManager {
  // Windows notification area. Null until the icon is actually on screen.
  let tray: Tray | null = null;
  // Kept for the life of the tray. A resized bitmap is dropped from the
  // notification area once the window hides, and a collected image goes blank.
  let trayIcon: NativeImage | null = null;
  let originalTrayIcon: NativeImage | null = null;

  return {
    /** Notification-area icon. Left click and "show" open the window; "quit" exits. */
    async install(): Promise<void> {
      if (tray || !shouldInstallSystemTray(process.platform)) return;
      const candidates = trayIconCandidates({
        platform: process.platform,
        isPackaged: app.isPackaged,
        resourcesDir: options.resourcesRoot(),
        execPath: process.execPath,
      });
      const icon = await loadTrayIcon(candidates);
      if (!icon) {
        desktopLog().warn(`tray icon missing: ${candidates.join(", ")}`);
        return;
      }
      // Pass the Windows ico through unchanged. Resizing it to one 32px bitmap is
      // what Windows removes from the notification area when the window is hidden.
      // The Linux panel wants a small PNG; a full app icon is dropped or drawn huge.
      trayIcon = process.platform === "linux" ? icon.resize({ width: 24, height: 24 }) : icon;
      originalTrayIcon = trayIcon;
      const created = new Tray(trayIcon);
      created.setToolTip("Octop");
      const labels = trayMenuLabels(app.getLocale());
      const menu = Menu.buildFromTemplate([
        { label: labels.show, click: () => options.onReveal() },
        { label: labels.liveControl, click: () => options.onLiveControl() },
        { type: "separator" },
        { label: labels.quit, click: () => app.quit() },
      ]);
      // Left click opens the window. The menu stays on right click so a left
      // click is not swallowed by the context menu on Windows. Linux panels open
      // the menu from the icon, so the same menu has to be the context menu.
      created.on("click", () => options.onReveal());
      created.on("double-click", () => options.onReveal());
      if (process.platform === "linux") created.setContextMenu(menu);
      else created.on("right-click", () => created.popUpContextMenu(menu));
      tray = created;
      desktopLog().info("tray icon ready");
    },

    destroy(): void {
      tray?.destroy();
      tray = null;
      trayIcon = null;
      originalTrayIcon = null;
    },

    refreshIcon(): void {
      // Hiding the last window makes Windows drop a bitmap tray icon. Put the
      // same image back so the notification area still has a way to reopen.
      if (tray && trayIcon && !tray.isDestroyed()) tray.setImage(trayIcon);
    },

    setCustomIcon(icon: NativeImage | null): void {
      if (!tray || !originalTrayIcon || tray.isDestroyed()) return;
      const size = process.platform === "linux" ? 24 : 32;
      trayIcon = icon ? icon.resize({ width: size, height: size }) : originalTrayIcon;
      tray.setImage(trayIcon);
    },

    isReady(): boolean {
      return tray !== null;
    },
  };
}
