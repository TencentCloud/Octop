import { app, BrowserWindow, dialog, protocol, screen, shell, type WebContents } from "electron";
import { join } from "node:path";

import { IPC_CHANNELS } from "../shared/ipc-contract";
import { startComputerUseOverlay, stopComputerUseOverlay } from "./computer-use/overlay";
import {
  dashboardDevOrigin,
  readDashboardDev,
  startDashboardDevServer,
  stopDashboardDevServer,
} from "./dev/dashboard-dev-server";
import { createGitHubStar } from "./github-star";
import { registerIpcHandlers } from "./ipc/register-ipc";
import { createLiveControl } from "./live-control/capsule";
import { desktopLog, installDesktopLog } from "./log/desktop-log";
import { registerProtocol } from "./protocol/register-protocol";
import { isExternalLink } from "./protocol/static-handler";
import { WsRelay } from "./protocol/ws-relay";
import { DeviceCredentialStore } from "./session/device-credential";
import { DeviceSessionClient } from "./session/device-session";
import { safeStorageCipher, warnIfKeychainUnavailable } from "./session/safe-storage-cipher";
import { loadStartupBranding } from "./storage/branding";
import { ClientSettingsStore, defaultClientSettingsPath } from "./storage/client-settings";
import {
  dashboardRoot,
  preparePortableRuntime,
  resolveProductVersion,
} from "./supervisor/portable-runtime";
import { buildSidecarEnv } from "./supervisor/process-tree";
import { reserveRandomPort } from "./supervisor/random-port";
import { readLoginShellEnv, resolveOctopHome } from "./supervisor/shell-env";
import { SidecarSupervisor } from "./supervisor/sidecar";
import { createShellUpdater } from "./update/shell-updater";
import { installWindowsAppMenu } from "./windows/app-menu-runtime";
import {
  applyNativeTheme,
  dashboardEntryUrl,
  isAppNavigation,
  PACKAGED_APP_ORIGIN,
  resolveWindowChromeTheme,
  windowBackground,
} from "./windows/chrome";
import { createEarlyWindow, type EarlyWindow } from "./windows/early-window";
import { createMainWindow, installDashboardGuards } from "./windows/main-window";
import { isWindowOnScreen, presentWindows, shouldKeepWindowOnClose } from "./windows/present";
import { WINDOWS_APP_USER_MODEL_ID } from "./windows/tray";
import { createTrayManager } from "./windows/tray-manager";

// Packaged renderer origin. Local dev replaces this with the Vite origin before
// the relay starts, and the relay accepts upgrades only from that origin (§5.2).
const WINDOW_ORIGIN = "octop://app";
const PRELOAD_PATH = join(__dirname, "../preload/index.js");
const SPLASH_PATH = join(__dirname, "../renderer/splash.html");
const ERROR_PATH = join(__dirname, "../renderer/error.html");

let supervisor: SidecarSupervisor | null = null;
let settingsStore: ClientSettingsStore;
// §7 accounts: renews the Dashboard session without a password. Registered by
// the renderer once it holds a JWT; used whenever that JWT has expired.
let deviceSession: DeviceSessionClient | null = null;
// Resolved after `whenReady` — `app.getVersion()` must not run at module load.
let appVersion = "";
// §6.3 step 1: once an install is under way the proxy answers 503 so no new API
// request is admitted while Python shuts down.
let apiAdmissionClosed = false;
let quitting = false;
let retrying = false;
// Default matches ClientSettingsStore. Boot and the settings IPC keep it current.
let closeBehavior: "quit" | "tray" = "tray";
// Set once the Dashboard has opened, so a later Dock click can open it again.
let dashboardOrigin: string | null = null;
// Current loopback port of the sidecar. Read per request (not captured), so a
// restart after a failed install can hand the proxy a new port.
let backendPort = 0;
// §5.2: WebSockets cannot ride the custom scheme, so the page dials this relay.
let wsRelay: WsRelay | null = null;
// Everything needed to (re)spawn the sidecar for this launch.
let backend: {
  interpreter: string;
  launchScript: string;
  cwd: string;
  octopHome: string;
  portableDir: string;
} | null = null;

const starDocuments = new WeakMap<WebContents, ReturnType<typeof createGitHubStar>>();
let allowLocalStar: (url: string) => boolean = () => false;

function resourcesRoot(): string {
  return app.isPackaged ? process.resourcesPath : join(__dirname, "../../resources");
}

const trayManager = createTrayManager({
  resourcesRoot,
  onReveal: () => revealAppWindow(),
  onLiveControl: () => liveControl.toggle(),
});

let dashboardWindow: BrowserWindow | null = null;

const liveControl = createLiveControl({
  preload: PRELOAD_PATH,
  appOrigin: () => dashboardOrigin,
  settings: () => settingsStore,
  onNavigate: openExternal,
  openApp: (path) => {
    revealAppWindow();
    if (path) dashboardWindow?.webContents.send(IPC_CHANNELS.liveControlOpenInApp, path);
  },
});

// A custom scheme used as the renderer origin must be declared privileged
// BEFORE the app is ready, otherwise `octop://app/` is not treated as a
// standard/secure origin and fetch/XHR/CORS break.
protocol.registerSchemesAsPrivileged([
  {
    scheme: "octop",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

function errorMessageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Append the desktop log path so a packaged failure says where to look. */
function errorDetail(detail?: string): string | undefined {
  const path = desktopLog().path;
  const text = [detail, path ? `日志: ${path}` : ""].filter((line) => line).join("\n");
  return text || undefined;
}

const REPLACEMENT_BLOCKED = "无法确认原后端进程已退出并释放端口，已取消重启。请检查日志。";

/** app.relaunch queues a new process. Reap this launch first, even on the error page. */
async function retryLaunch(): Promise<void> {
  if (quitting || retrying || apiAdmissionClosed) return;
  retrying = true;
  try {
    wsRelay?.closeConnections();
    const sidecar = supervisor;
    if (sidecar) {
      await sidecar.stop();
      if (!(await sidecar.canReplace())) {
        dialog.showErrorBox("无法重试启动", REPLACEMENT_BLOCKED);
        return;
      }
    }
    if (quitting || apiAdmissionClosed || supervisor !== sidecar) return;
    app.relaunch();
    app.quit();
  } finally {
    retrying = false;
  }
}

async function reportStall(sidecar: SidecarSupervisor): Promise<void> {
  const { response } = await dialog.showMessageBox({
    type: "warning",
    message: "本地服务连续多次未响应，已请求线程诊断。",
    detail: errorDetail("重试启动会中断正在运行的任务。"),
    buttons: ["继续等待", "重试启动"],
    defaultId: 0,
    cancelId: 0,
  });
  if (response === 1 && supervisor === sidecar) await retryLaunch();
}

/** Spawn the Python sidecar on a fresh loopback port and wait for health. */
async function startBackend(): Promise<boolean> {
  if (!backend || quitting || retrying) return false;
  const previous = supervisor;
  if (previous && !(await previous.canReplace())) {
    desktopLog().error(REPLACEMENT_BLOCKED);
    if (!quitting) dialog.showErrorBox("无法重启本地服务", REPLACEMENT_BLOCKED);
    return false;
  }
  const port = await reserveRandomPort();
  if (quitting || retrying || previous !== supervisor) return false;
  const env = buildSidecarEnv(process.env, {
    octopHome: backend.octopHome,
    portableDir: backend.portableDir,
    port,
    bindHost: "127.0.0.1",
  });
  backendPort = port;
  const sidecar = new SidecarSupervisor({
    executable: backend.interpreter,
    args: [backend.launchScript, "run"],
    env,
    cwd: backend.cwd,
    port,
    onStall: process.platform === "win32"
      ? (sample) => {
          desktopLog().warn(`sidecar pid=${sidecar.pid} health stalled, stack sample requested ${sample}/3`);
          if (sample === 3) {
            void reportStall(sidecar).catch((err) => desktopLog().error(errorMessageOf(err)));
          }
        }
      : undefined,
    onExit: ({ code, signal, requested, output }) => {
      const summary = `sidecar exited code=${code ?? "null"} signal=${signal ?? "null"}`;
      // A clean exit, or a stop this shell already asked for, is not a crash.
      if (requested || quitting || (code === 0 && signal === null)) {
        desktopLog().info(summary);
        return;
      }
      desktopLog().error(summary);
      const tail = output.trim();
      if (tail) desktopLog().error(tail);
    },
  });
  supervisor = sidecar;
  sidecar.start();
  desktopLog().info(`starting sidecar pid=${sidecar.pid} on 127.0.0.1:${port}`);
  const ready = await sidecar.waitUntilReady();
  if (!ready && !quitting && !retrying) {
    desktopLog().error(`sidecar was not ready on 127.0.0.1:${port}`);
    if (sidecar.isRunning()) desktopLog().error(REPLACEMENT_BLOCKED);
  }
  return ready;
}

function openExternal(url: string): void {
  if (isExternalLink(url)) void shell.openExternal(url);
}

/** Close-to-tray and the "backend ready" signal. Shared by the first window and a later one. */
function watchDashboardLifetime(win: BrowserWindow): void {
  dashboardWindow = win;
  win.on("closed", () => {
    if (dashboardWindow === win) dashboardWindow = null;
    // Left alone, the hidden capsule would keep `window-all-closed` from firing.
    liveControl.close();
  });
  win.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) starDocuments.delete(win.webContents);
  });
  win.on("close", (event) => {
    if (
      !shouldKeepWindowOnClose({
        platform: process.platform,
        closeBehavior,
        quitting,
        trayReady: trayManager.isReady(),
      })
    ) {
      return;
    }
    // Hide instead of destroy. macOS comes back from the Dock; Windows and
    // Linux come back from the tray icon. The next click shows this same
    // window rather than a fresh load.
    event.preventDefault();
    win.hide();
    trayManager.refreshIcon();
  });
  win.webContents.on("did-finish-load", () => {
    if (win.isDestroyed()) return;
    if (allowLocalStar(win.webContents.getURL())) {
      starDocuments.set(win.webContents, createGitHubStar());
    }
    win.webContents.send(IPC_CHANNELS.onBackendReady, { ok: true });
  });
}

/** Tell the page when maximize flips, so the glyph can switch to restore. */
function watchLinuxCaptionState(win: BrowserWindow): void {
  if (process.platform !== "linux") return;
  const publish = () => {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return;
    win.webContents.send(IPC_CHANNELS.windowMaximized, win.isMaximized());
  };
  win.on("maximize", publish);
  win.on("unmaximize", publish);
}

function openDashboardWindow(appOrigin: string): BrowserWindow {
  dashboardOrigin = appOrigin;
  const chromeTheme = resolveWindowChromeTheme(settingsStore.load().themeBackground);
  const win = createMainWindow({
    preload: PRELOAD_PATH,
    theme: chromeTheme,
    backgroundColor: windowBackground(chromeTheme.mode),
    entryUrl: dashboardEntryUrl(chromeTheme.scheme ?? chromeTheme.mode, appOrigin),
    appOrigin,
    onNavigate: openExternal,
  });
  watchDashboardLifetime(win);
  watchLinuxCaptionState(win);
  return win;
}

/** Keep the splash window and load the Dashboard into it. */
function continueInEarlyWindow(early: EarlyWindow, appOrigin: string): void {
  dashboardOrigin = appOrigin;
  const win = early.browserWindow;
  if (win.isDestroyed()) {
    openDashboardWindow(appOrigin);
    return;
  }
  installDashboardGuards(win, { appOrigin, onNavigate: openExternal });
  watchDashboardLifetime(win);
  const chromeTheme = resolveWindowChromeTheme(settingsStore.load().themeBackground);
  void win.loadURL(dashboardEntryUrl(chromeTheme.scheme ?? chromeTheme.mode, appOrigin));
}

/**
 * Windows will not raise a window that was hidden while another app was
 * active. Briefly pinning it forces the foreground, then releases it.
 */
function raiseHiddenWindows(windows: readonly BrowserWindow[]): void {
  if (process.platform !== "win32") return;
  for (const win of windows) {
    if (win.isDestroyed()) continue;
    win.setAlwaysOnTop(true);
    win.show();
    win.focus();
    win.setAlwaysOnTop(false);
  }
}

/** Dock click, tray click, and a second launch. Show what is already open, or open it. */
function revealAppWindow(): void {
  if (quitting) return;
  const capsule = liveControl.window();
  const windows = BrowserWindow.getAllWindows().filter((win) => win !== capsule);
  if (presentWindows(windows) > 0) {
    // The click is the user asking for this app. Steal so a hidden window
    // comes forward even when another app was active.
    app.focus({ steal: true });
    raiseHiddenWindows(windows);
    const areas = screen.getAllDisplays().map((display) => display.workArea);
    if (areas.length === 0) return;
    for (const win of windows) {
      if (win.isDestroyed()) continue;
      if (!isWindowOnScreen(win.getBounds(), areas)) win.center();
    }
    return;
  }
  if (dashboardOrigin) openDashboardWindow(dashboardOrigin);
}

async function boot(): Promise<void> {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return;
  }

  if (process.platform === "win32") {
    app.setAppUserModelId(WINDOWS_APP_USER_MODEL_ID);
  }

  // Resolve the same home for the startup image and the sidecar. GUI apps
  // on macOS and Linux may only receive OCTOP_HOME from the login shell.
  const loginEnv =
    process.platform === "win32" ? Promise.resolve({}) : readLoginShellEnv(process.env.SHELL);
  appVersion = await resolveProductVersion(resourcesRoot());
  installWindowsAppMenu(appVersion);

  settingsStore = new ClientSettingsStore(defaultClientSettingsPath(app.getPath("userData")));
  const settings = settingsStore.load();
  closeBehavior = settings.closeBehavior;
  // Apply the source before resolving, so a stored "system" reads the OS
  // preference rather than whatever an earlier explicit source left behind.
  applyNativeTheme({
    mode: settings.themeBackground === "dark" ? "dark" : "light",
    scheme: settings.themeBackground,
  });
  const chromeTheme = resolveWindowChromeTheme(settings.themeBackground);

  const loginShellEnv = await loginEnv;
  const octopHome = resolveOctopHome(process.env, loginShellEnv);
  const branding = await loadStartupBranding(octopHome);
  const early = createEarlyWindow({
    branding,
    onRetry: () => void retryLaunch().catch((err) => desktopLog().error(errorMessageOf(err))),
    splashFile: SPLASH_PATH,
    errorFile: ERROR_PATH,
    version: appVersion,
    // Same preload as the Dashboard: this window loads that page next, and a
    // BrowserWindow cannot swap its preload.
    preload: PRELOAD_PATH,
    theme: chromeTheme,
  });
  watchLinuxCaptionState(early.browserWindow);

  installDesktopLog(octopHome);
  desktopLog().info(`desktop ${appVersion} home=${octopHome}`);
  await trayManager.install();
  // The backend marks computer use turns under <home>/run; show the takeover overlay.
  startComputerUseOverlay(octopHome, "Octop");

  const runtime = await preparePortableRuntime({
    octopHome,
    appVersion,
    resourcesDir: resourcesRoot(),
    errorDetail,
  });
  if (!runtime.ok) {
    early.showError({ message: runtime.message, detail: runtime.detail });
    return;
  }
  const { portableDir } = runtime;

  const interpreter = join(
    portableDir,
    "runtime",
    process.platform === "win32" ? "python.exe" : "bin/python3",
  );
  backend = {
    interpreter,
    launchScript: join(portableDir, "launch.py"),
    cwd: portableDir,
    octopHome,
    portableDir,
  };

  // §7 accounts: the device credential lives in the data root, next to the
  // database it unlocks, and only the main process ever sees it.
  const cipher = safeStorageCipher();
  await warnIfKeychainUnavailable(cipher);
  const credentialStore = new DeviceCredentialStore(octopHome, cipher);
  try {
    // v1 could leave a plaintext credential behind; this is the only place that
    // adopts it — re-encrypting when a keychain exists, deleting it otherwise.
    await credentialStore.migrate();
  } catch (err) {
    desktopLog().warn(`[desktop] device credential migration failed: ${String(err)}`);
  }
  deviceSession = new DeviceSessionClient({
    store: credentialStore,
    baseUrl: () => (apiAdmissionClosed || retrying || !backendPort ? null : `http://127.0.0.1:${backendPort}`),
    label: `${process.platform}-${process.arch}`,
  });

  const proto = registerProtocol({
    staticRootDir: dashboardRoot(portableDir),
    octopHome,
    appVersion,
    resourcesRoot,
    getBackendPort: () => backendPort,
    isApiAdmissionClosed: () => apiAdmissionClosed || retrying,
    onTrayIconChange: (icon) => trayManager.setCustomIcon(icon),
  });
  allowLocalStar = proto.allowLocalStar;

  const updater = createShellUpdater({
    getAppVersion: () => appVersion,
    getSettingsStore: () => settingsStore,
    getSupervisor: () => supervisor,
    getWsRelay: () => wsRelay,
    setApiAdmissionClosed: (closed) => {
      apiAdmissionClosed = closed;
    },
    startBackend,
  });

  const dashboardDev = app.isPackaged ? null : readDashboardDev(process.env);
  const windowOrigin = dashboardDev ? dashboardDevOrigin(dashboardDev.port) : WINDOW_ORIGIN;
  registerIpcHandlers({
    getAppVersion: () => appVersion,
    getSettingsStore: () => settingsStore,
    getDeviceSession: () => deviceSession,
    getWsRelay: () => wsRelay,
    updater,
    starDocuments,
    allowLocalStar,
    isDashboard: (sender) =>
      dashboardWindow?.webContents === sender && isAppNavigation(sender.getURL(), windowOrigin),
    isLiveControl: (sender) => liveControl.owns(sender),
    onCloseBehaviorChange: (behavior) => {
      closeBehavior = behavior;
    },
  });

  // §5.2: the page learns only this relay's ephemeral port, never the sidecar's.
  // A bind failure must not abort the launch — the Dashboard then finds no
  // endpoint and falls back to its page-origin URLs, i.e. no live streams.
  wsRelay = new WsRelay({
    backendPort: () => (apiAdmissionClosed || retrying || !backendPort ? 0 : backendPort),
    allowedOrigin: windowOrigin,
  });
  try {
    await wsRelay.start();
  } catch (err) {
    desktopLog().warn(`[desktop] websocket relay unavailable: ${errorMessageOf(err)}`);
    wsRelay = null;
  }

  const ready = await startBackend();
  if (quitting || retrying) return;
  if (!ready) {
    early.showError({
      message: "Python 后端未能就绪（健康检查超时或进程提前退出）。请查看日志后重试。",
      detail: errorDetail(
        backend ? `启动器: ${backend.launchScript}\n端口: 127.0.0.1:${backendPort}` : undefined,
      ),
    });
    return;
  }

  if (dashboardDev) {
    try {
      desktopLog().info(`[dev] dashboard hot reload at ${windowOrigin}`);
      await startDashboardDevServer({
        sourceDir: dashboardDev.sourceDir,
        port: dashboardDev.port,
        apiPort: backendPort,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      desktopLog().error(`dashboard dev server failed: ${detail}`);
      early.showError({
        message: "仪表盘开发服务器没有起来，页面无法热更新。",
        detail: errorDetail(detail),
      });
      return;
    }
  }

  // Stay in the splash window. Closing it and opening another one is the
  // flash the user sees when "正在准备本地服务" finishes.
  const appOrigin = dashboardDev ? windowOrigin : PACKAGED_APP_ORIGIN;
  continueInEarlyWindow(early, appOrigin);
  liveControl.registerShortcut();
}

app.whenReady().then(boot).catch((err) => {
  desktopLog().error(
    `octop-desktop boot failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
  );
  app.quit();
});

app.on("second-instance", () => {
  revealAppWindow();
});

// macOS emits this for a Dock click. With no listener the process stays in the
// Dock after the window is closed or hidden, and the click does nothing.
app.on("activate", () => {
  revealAppWindow();
});

async function stopBackend(): Promise<void> {
  try {
    stopDashboardDevServer();
    await wsRelay?.stop();
  } finally {
    await supervisor?.stop();
    if (supervisor?.isRunning()) {
      desktopLog().error(`sidecar pid=${supervisor.pid} still running after forced shutdown`);
    }
  }
}

let stopping = false;
app.on("before-quit", (event) => {
  if (stopping) event.preventDefault();
  if (quitting) return;
  quitting = true;
  trayManager.destroy();
  liveControl.dispose();
  stopComputerUseOverlay();
  if (!supervisor && !wsRelay) return;
  // §3.4: the sidecar runs in its own process group, so quitting without
  // waiting would orphan Python. Give it the grace window, then really quit.
  event.preventDefault();
  stopping = true;
  // Close the relay first: nothing may attach to a sidecar that is shutting
  // down, and its listening socket would keep the process alive otherwise.
  void stopBackend()
    .catch((err) =>
      desktopLog().error(
        `octop-desktop quit failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
      ),
    )
    .finally(() => {
      stopping = false;
      app.quit();
    });
});

app.on("window-all-closed", () => {
  // darwin + tray keeps the process so the Dock icon can open the window again.
  // Windows and Linux hide the dashboard window instead of closing it, so this
  // does not fire for that button. A real close (the splash, or closeBehavior
  // quit) still exits.
  if (process.platform !== "darwin" || closeBehavior === "quit") app.quit();
});

/**
 * Terminal Ctrl+C, `kill`, an IDE stop button and a service manager all send a
 * signal rather than a quit event, and the default action kills the shell
 * outright — `before-quit` never runs, so the sidecar survives as an orphan.
 * Python is spawned detached (§3.1) precisely so it is not in the terminal's
 * process group, which means the shell is the only one who can reap it.
 */
let signalReceived = 0;

async function shutdownFromSignal(signal: NodeJS.Signals): Promise<void> {
  signalReceived += 1;
  if (signalReceived > 1) {
    // Second Ctrl+C: the user wants out now, do not wait for the grace window.
    app.exit(0);
    return;
  }
  desktopLog().warn(`[desktop] ${signal} received — stopping the Python sidecar…`);
  // Keep `before-quit` from preventDefault-ing into a second stop attempt; the
  // exit below is deliberate and must not be deferred again.
  quitting = true;
  stopping = true;
  trayManager.destroy();
  try {
    await stopBackend();
  } catch (err) {
    desktopLog().error(
      `octop-desktop shutdown failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
    );
  } finally {
    // `app.exit` skips `before-quit`/`will-quit`, so nothing can keep the
    // process alive after Python is gone.
    app.exit(0);
  }
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  // Ctrl+C in a dev terminal is a normal way to stop the app, so exit 0 instead
  // of 130: pnpm prints "ELIFECYCLE Command failed" for non-zero exits.
  process.on(signal, () => void shutdownFromSignal(signal));
}
