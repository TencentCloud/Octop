import { app, BrowserWindow, dialog, Menu } from "electron";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { release as osRelease, type as osType } from "node:os";
import { dirname, join } from "node:path";

import {
  formatAboutDetail,
  formatAboutOs,
  resolveGitStamp,
  windowsInstallScope,
} from "./about-info";
import { windowsApplicationMenu, type WindowsMenuCommandId } from "./app-menu";
import { usesCaptionOverlay } from "./chrome";

function repoRootWithGit(start: string): string | null {
  let dir = start;
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

function readGitStamp(args: readonly string[]): string | null {
  const root = repoRootWithGit(app.getAppPath());
  if (!root) return null;
  try {
    const out = execFileSync("git", [...args], {
      cwd: root,
      encoding: "utf8",
      timeout: 2000,
      windowsHide: true,
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

export function showAboutDialog(version: string): void {
  const locale = app.getLocale();
  const stamp = resolveGitStamp(readGitStamp, {
    commit: process.env.OCTOP_GIT_COMMIT,
    date: process.env.OCTOP_GIT_DATE,
  });
  void dialog.showMessageBox({
    type: "info",
    title: locale.toLowerCase().startsWith("zh") ? "关于 Octop" : "About Octop",
    message: "Octop",
    detail: formatAboutDetail({
      version,
      setup: windowsInstallScope(process.execPath),
      commit: stamp.commit,
      date: stamp.date,
      electron: process.versions.electron ?? "",
      chromium: process.versions.chrome ?? "",
      node: process.versions.node ?? "",
      v8: process.versions.v8 ?? "",
      os: formatAboutOs(osType(), process.arch, osRelease()),
    }),
  });
}

/** Run one caption-menu command. Roles stay on the native menu for accelerators. */
export function runWindowsMenuCommand(
  win: BrowserWindow,
  command: WindowsMenuCommandId,
  appVersion: string,
): void {
  const contents = win.webContents;
  switch (command) {
    case "close":
      win.close();
      return;
    case "quit":
      app.quit();
      return;
    case "undo":
      contents.undo();
      return;
    case "redo":
      contents.redo();
      return;
    case "cut":
      contents.cut();
      return;
    case "copy":
      contents.copy();
      return;
    case "paste":
      contents.paste();
      return;
    case "delete":
      contents.delete();
      return;
    case "selectAll":
      contents.selectAll();
      return;
    case "reload":
      contents.reload();
      return;
    case "forceReload":
      contents.reloadIgnoringCache();
      return;
    case "toggleDevTools":
      contents.toggleDevTools();
      return;
    case "resetZoom":
      contents.setZoomLevel(0);
      return;
    case "zoomIn":
      contents.setZoomLevel(contents.getZoomLevel() + 1);
      return;
    case "zoomOut":
      contents.setZoomLevel(contents.getZoomLevel() - 1);
      return;
    case "togglefullscreen":
      win.setFullScreen(!win.isFullScreen());
      return;
    case "about":
      showAboutDialog(appVersion);
      return;
  }
}

/** Caption menu on Windows and Linux. macOS keeps the system menu bar. */
export function installWindowsAppMenu(version: string): void {
  if (!usesCaptionOverlay()) return;
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(windowsApplicationMenu(app.getLocale(), () => showAboutDialog(version))),
  );
}
