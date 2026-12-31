/**
 * Live Control window (Electron side): a small always-on-top window that hosts
 * the Dashboard's `/live-control` page over whatever app the user is in.
 *
 * The page decides its height and the window follows, so it never covers more
 * of the screen than the capsule itself. It is excluded from screen capture:
 * the expert does not see it in its own screenshots (not supported on Linux).
 */

import { BrowserWindow, globalShortcut, ipcMain, screen, type WebContents } from "electron";

import { IPC_CHANNELS, type LiveControlShortcut } from "../../shared/ipc-contract";
import { desktopLog } from "../log/desktop-log";
import type { ClientSettingsStore } from "../storage/client-settings";
import { installDashboardGuards } from "../windows/main-window";
import {
  initialBounds,
  isCapsuleUrl,
  isDashboardPath,
  LIVE_CONTROL_PATH,
  resizedBounds,
} from "./capsule-state";

/** A custom theme may replace the Dashboard and have no such page. */
const READY_TIMEOUT_MS = 15_000;

export interface LiveControlOptions {
  preload: string;
  /** Null until the Dashboard has opened once. */
  appOrigin: () => string | null;
  settings: () => ClientSettingsStore;
  onNavigate: (url: string) => void;
  /** Bring the main window forward, on *path* when one is given. */
  openApp: (path?: string) => void;
}

export interface LiveControl {
  toggle(): void;
  registerShortcut(): void;
  owns(sender: WebContents): boolean;
  window(): BrowserWindow | null;
  close(): void;
  dispose(): void;
}

export function createLiveControl(options: LiveControlOptions): LiveControl {
  let win: BrowserWindow | null = null;
  let ready = false;
  let readyTimer: NodeJS.Timeout | null = null;
  let active = "";
  let registered = false;

  const live = () => (win && !win.isDestroyed() ? win : null);
  const owns = (sender: WebContents) => live()?.webContents === sender;

  function close(): void {
    if (readyTimer) clearTimeout(readyTimer);
    readyTimer = null;
    live()?.destroy();
    win = null;
  }

  /** The page cannot run here (signed out, or a theme without it). */
  function giveUp(reason: string): void {
    desktopLog().warn(`live control: ${reason}`);
    close();
    options.openApp();
  }

  function cursorDisplay() {
    return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  }

  function reveal(target: BrowserWindow): void {
    target.show();
    target.focus();
    target.webContents.send(IPC_CHANNELS.liveControlShown);
  }

  function open(origin: string): void {
    const created = new BrowserWindow({
      ...initialBounds(cursorDisplay().workArea),
      show: false,
      title: "Octop",
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      // Called up by the shortcut, a panel takes keys without making Octop the
      // active app. A click on it still does.
      ...(process.platform === "darwin" ? { type: "panel" } : {}),
      webPreferences: {
        preload: options.preload,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
      },
    });
    win = created;
    ready = false;
    created.setAlwaysOnTop(true, "screen-saver");
    created.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    created.setContentProtection(true);
    installDashboardGuards(created, { appOrigin: origin, onNavigate: options.onNavigate });
    created.webContents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (isMainFrame && !isCapsuleUrl(url)) giveUp("page left its route");
    });
    created.webContents.on("render-process-gone", (_event, details) => {
      if (win === created) giveUp(`page process gone (${details.reason})`);
    });
    created.on("closed", () => {
      if (win === created) win = null;
    });
    readyTimer = setTimeout(() => giveUp("page did not load"), READY_TIMEOUT_MS);
    created.loadURL(`${origin}${LIVE_CONTROL_PATH}`).catch((err: unknown) => {
      if (win === created) giveUp(`page failed to load: ${String(err)}`);
    });
  }

  function toggle(): void {
    const origin = options.appOrigin();
    if (!origin) {
      options.openApp();
      return;
    }
    const current = live();
    if (!current) {
      open(origin);
      return;
    }
    // Still loading: it shows itself once the page has reported its height.
    if (!ready) return;
    if (current.isVisible()) {
      hide(current);
      return;
    }
    const display = cursorDisplay();
    const bounds = current.getBounds();
    if (screen.getDisplayMatching(bounds).id !== display.id) {
      current.setBounds(initialBounds(display.workArea, bounds.height));
    }
    reveal(current);
  }

  function hide(target: BrowserWindow): void {
    target.hide();
    // The page stops listening while it is out of sight.
    target.webContents.send(IPC_CHANNELS.liveControlHidden);
  }

  function setShortcut(accelerator: string): LiveControlShortcut {
    if (active) globalShortcut.unregister(active);
    active = "";
    registered = false;
    if (accelerator) {
      try {
        registered = globalShortcut.register(accelerator, toggle);
      } catch (err) {
        desktopLog().warn(`live control: bad shortcut ${accelerator}: ${String(err)}`);
      }
      if (registered) active = accelerator;
      else desktopLog().warn(`live control: shortcut unavailable: ${accelerator}`);
    }
    return { accelerator, registered };
  }

  ipcMain.on(IPC_CHANNELS.liveControlToggle, toggle);
  ipcMain.on(IPC_CHANNELS.liveControlHide, (event) => {
    if (owns(event.sender)) hide(win!);
  });
  ipcMain.on(IPC_CHANNELS.liveControlResize, (event, height: unknown) => {
    const current = live();
    if (!current || !owns(event.sender) || typeof height !== "number") return;
    const bounds = current.getBounds();
    current.setBounds(
      resizedBounds(bounds, height, screen.getDisplayMatching(bounds).workArea),
    );
    if (ready) return;
    ready = true;
    if (readyTimer) clearTimeout(readyTimer);
    readyTimer = null;
    reveal(current);
  });
  ipcMain.on(IPC_CHANNELS.liveControlReleaseFocus, (event) => {
    if (owns(event.sender)) win!.blur();
  });
  ipcMain.on(IPC_CHANNELS.liveControlOpenInApp, (event, path: unknown) => {
    if (owns(event.sender) && isDashboardPath(path)) options.openApp(path);
  });
  ipcMain.handle(
    IPC_CHANNELS.liveControlShortcutGet,
    (): LiveControlShortcut => ({
      accelerator: options.settings().load().liveControlShortcut,
      registered,
    }),
  );
  ipcMain.handle(IPC_CHANNELS.liveControlShortcutSet, (event, value: unknown) => {
    const store = options.settings();
    if (!owns(event.sender) || typeof value !== "string") {
      return { accelerator: store.load().liveControlShortcut, registered };
    }
    return setShortcut(store.save({ liveControlShortcut: value }).liveControlShortcut);
  });

  return {
    toggle,
    registerShortcut: () => void setShortcut(options.settings().load().liveControlShortcut),
    owns,
    window: live,
    close,
    dispose(): void {
      setShortcut("");
      close();
    },
  };
}
