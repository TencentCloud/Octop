/**
 * Computer use takeover overlay (Electron side). See overlay-state.ts.
 *
 * Border windows are click-through; the banner takes clicks only for Stop and
 * never takes focus, so the expert keeps typing into the app it operates. All
 * overlay windows are excluded from screen capture, so they never show up in
 * the screenshots the expert takes.
 */

import { mkdirSync, readFile, unwatchFile, watchFile, writeFileSync } from "node:fs";
import { join } from "node:path";

import { app, BrowserWindow, screen } from "electron";

import { desktopLog } from "../log/desktop-log";
import {
  ACTIVITY_FILE,
  bannerBounds,
  bannerPage,
  borderPage,
  FADE_OUT_MS,
  FADE_OUT_SCRIPT,
  HIDE_DELAY_MS,
  isTakeoverLive,
  overlayCopy,
  parseTakeoverState,
  STOP_FILE,
  STOP_URL,
  stoppingScript,
  subtitle,
  updateSubtitleScript,
  type OverlayCopy,
  type TakeoverState,
} from "./overlay-state";

const POLL_MS = 400;

function overlayWindow(options: Electron.BrowserWindowConstructorOptions): BrowserWindow {
  const win = new BrowserWindow({
    ...options,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    ...(process.platform === "darwin" ? { type: "panel" } : {}),
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setContentProtection(true);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  return win;
}

function load(win: BrowserWindow, html: string): Promise<void> {
  return win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

class TakeoverOverlay {
  private borders: BrowserWindow[] = [];
  private banner: BrowserWindow | null = null;
  private state: TakeoverState | null = null;
  private hideTimer: NodeJS.Timeout | null = null;
  private staleTimer: NodeJS.Timeout | null = null;
  private stopping = false;
  private copy: OverlayCopy;

  constructor(
    private readonly runDir: string,
    private readonly product: string,
  ) {
    this.copy = overlayCopy(app.getLocale(), product);
  }

  start(): void {
    const file = join(this.runDir, ACTIVITY_FILE);
    watchFile(file, { interval: POLL_MS }, () => this.read(file));
    this.read(file);
    this.staleTimer = setInterval(() => this.apply(), 5_000);
  }

  dispose(): void {
    unwatchFile(join(this.runDir, ACTIVITY_FILE));
    if (this.staleTimer) clearInterval(this.staleTimer);
    this.destroyWindows();
  }

  private read(file: string): void {
    readFile(file, "utf8", (err, raw) => {
      this.state = err ? null : parseTakeoverState(raw);
      this.apply();
    });
  }

  private apply(): void {
    if (isTakeoverLive(this.state, Date.now())) {
      if (this.hideTimer) {
        clearTimeout(this.hideTimer);
        this.hideTimer = null;
      }
      void this.show();
    } else if (this.banner && !this.hideTimer) {
      this.hideTimer = setTimeout(() => {
        this.hideTimer = null;
        void this.hide();
      }, HIDE_DELAY_MS);
    }
  }

  private async show(): Promise<void> {
    if (this.banner && !this.banner.isDestroyed()) {
      if (this.stopping) return;
      const update = updateSubtitleScript(subtitle(this.state, this.copy));
      void this.banner.webContents.executeJavaScript(update).catch(() => {});
      return;
    }
    this.stopping = false;
    this.copy = overlayCopy(this.state?.locale || app.getLocale(), this.product);
    const sub = subtitle(this.state, this.copy);
    const banner = overlayWindow(bannerBounds(screen.getPrimaryDisplay().workArea));
    this.banner = banner;
    // The page's CSP allows no scripts; only main runs code in it.
    banner.webContents.on("will-navigate", (event, url) => {
      event.preventDefault();
      if (url === STOP_URL) this.requestStop();
    });
    this.borders = screen.getAllDisplays().map((display) => {
      const border = overlayWindow({ ...display.bounds });
      border.setIgnoreMouseEvents(true);
      return border;
    });
    await Promise.all([
      load(banner, bannerPage(this.copy, sub)),
      ...this.borders.map((border) => load(border, borderPage())),
    ]).catch((err: unknown) => desktopLog().warn(`computer use overlay failed to load: ${String(err)}`));
    if (this.banner !== banner) return;
    for (const border of this.borders) if (!border.isDestroyed()) border.showInactive();
    if (!banner.isDestroyed()) banner.showInactive();
  }

  private async hide(): Promise<void> {
    const windows = [this.banner, ...this.borders].filter(
      (win): win is BrowserWindow => win !== null && !win.isDestroyed(),
    );
    this.banner = null;
    this.borders = [];
    await Promise.all(
      windows.map((win) => win.webContents.executeJavaScript(FADE_OUT_SCRIPT).catch(() => {})),
    );
    setTimeout(() => {
      for (const win of windows) if (!win.isDestroyed()) win.destroy();
    }, FADE_OUT_MS);
  }

  private requestStop(): void {
    if (this.stopping) return;
    this.stopping = true;
    try {
      mkdirSync(this.runDir, { recursive: true });
      writeFileSync(join(this.runDir, STOP_FILE), String(Date.now()));
      desktopLog().info("computer use: user pressed Stop");
    } catch (err) {
      desktopLog().warn(`computer use: cannot write stop request: ${String(err)}`);
    }
    void this.banner?.webContents.executeJavaScript(stoppingScript(this.copy.stopping)).catch(() => {});
  }

  private destroyWindows(): void {
    for (const win of [this.banner, ...this.borders]) if (win && !win.isDestroyed()) win.destroy();
    this.banner = null;
    this.borders = [];
  }
}

let overlay: TakeoverOverlay | null = null;

/** Watch ``<octopHome>/run`` and show the takeover overlay while an expert operates the desktop. */
export function startComputerUseOverlay(octopHome: string, product: string): void {
  if (overlay) return;
  overlay = new TakeoverOverlay(join(octopHome, "run"), product);
  overlay.start();
}

export function stopComputerUseOverlay(): void {
  overlay?.dispose();
  overlay = null;
}
