import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  type WebContents,
} from "electron";

import {
  IPC_CHANNELS,
  type ClientSettings,
  type IssuedSession,
  type PlatformInfo,
} from "../../shared/ipc-contract";
import type { createGitHubStar } from "../github-star";
import type { WsRelay } from "../protocol/ws-relay";
import type { DeviceSessionClient } from "../session/device-session";
import type { ClientSettingsStore } from "../storage/client-settings";
import type { ShellUpdater } from "../update/shell-updater";
import { windowsMenuCommandId, windowsMenuModel } from "../windows/app-menu";
import { runWindowsMenuCommand } from "../windows/app-menu-runtime";
import {
  applyWindowChromeTheme,
  parseWindowChromeTheme,
  usesCaptionOverlay,
} from "../windows/chrome";

/** Linux page-drawn caption buttons. Other platforms keep the native ones. */
function linuxCaptionWindow(sender: WebContents): BrowserWindow | null {
  if (process.platform !== "linux") return null;
  const win = BrowserWindow.fromWebContents(sender);
  if (!win || win.isDestroyed()) return null;
  return win;
}

/** A JWT the shell will forward: non-empty, bounded, nothing else assumed. */
function isUsableAccessToken(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 4096;
}

export interface RegisterIpcContext {
  getAppVersion: () => string;
  getSettingsStore: () => ClientSettingsStore;
  getDeviceSession: () => DeviceSessionClient | null;
  getWsRelay: () => WsRelay | null;
  updater: ShellUpdater;
  starDocuments: WeakMap<WebContents, ReturnType<typeof createGitHubStar>>;
  allowLocalStar: (url: string) => boolean;
  isDashboard: (sender: WebContents) => boolean;
  isLiveControl: (sender: WebContents) => boolean;
  onCloseBehaviorChange: (behavior: ClientSettings["closeBehavior"]) => void;
}

export function registerIpcHandlers(ctx: RegisterIpcContext): void {
  function starDocument(event: IpcMainInvokeEvent) {
    const { sender, senderFrame } = event;
    const service = ctx.starDocuments.get(sender);
    if (!service || !senderFrame) return null;
    const url = senderFrame.url;
    const valid = () =>
      !sender.isDestroyed() &&
      ctx.starDocuments.get(sender) === service &&
      senderFrame === sender.mainFrame &&
      senderFrame.url === url &&
      sender.isFocused() &&
      Boolean(BrowserWindow.fromWebContents(sender)?.isVisible()) &&
      ctx.allowLocalStar(url);
    return { service, valid };
  }

  ipcMain.handle(IPC_CHANNELS.githubStarCheck, (event) => {
    const doc = starDocument(event);
    return doc?.service.check(doc.valid) ?? { kind: "web" };
  });
  ipcMain.handle(IPC_CHANNELS.githubStarSubmit, (event, ticket: unknown) => {
    const doc = starDocument(event);
    return doc?.service.star(ticket, doc.valid) ?? "unknown";
  });
  ipcMain.handle(
    IPC_CHANNELS.getPlatformInfo,
    (): PlatformInfo => ({
      platform: process.platform as PlatformInfo["platform"],
      arch: process.arch,
      isDesktop: true,
    }),
  );

  ipcMain.handle(IPC_CHANNELS.openDirectoryPicker, async ({ sender, senderFrame }) => {
    if (senderFrame !== sender.mainFrame || !ctx.isDashboard(sender)) return null;
    const win = BrowserWindow.fromWebContents(sender);
    if (!win || win.isDestroyed() || !win.isVisible()) return null;
    const result = await dialog.showOpenDialog(win, {
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || sender.isDestroyed() || senderFrame !== sender.mainFrame) return null;
    return result.filePaths[0] ?? null;
  });

  ipcMain.handle(IPC_CHANNELS.windowsMenuModel, () => {
    if (!usesCaptionOverlay()) return null;
    return windowsMenuModel(app.getLocale());
  });
  ipcMain.handle(IPC_CHANNELS.windowsMenuInvoke, (event, id: unknown) => {
    const command = windowsMenuCommandId(id);
    if (!command || !usesCaptionOverlay()) return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    runWindowsMenuCommand(win, command, ctx.getAppVersion());
  });

  ipcMain.on(IPC_CHANNELS.windowMinimize, (event) => {
    linuxCaptionWindow(event.sender)?.minimize();
  });
  ipcMain.on(IPC_CHANNELS.windowToggleMaximize, (event) => {
    const win = linuxCaptionWindow(event.sender);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on(IPC_CHANNELS.windowClose, (event) => {
    linuxCaptionWindow(event.sender)?.close();
  });
  ipcMain.handle(IPC_CHANNELS.windowIsMaximized, (event): boolean => {
    return linuxCaptionWindow(event.sender)?.isMaximized() ?? false;
  });

  ipcMain.handle(
    IPC_CHANNELS.clientSettingsGet,
    (): ClientSettings => ctx.getSettingsStore().load(),
  );
  ipcMain.handle(IPC_CHANNELS.clientSettingsSet, (_e, patch: Partial<ClientSettings>) => {
    const saved = ctx.getSettingsStore().save(patch);
    ctx.onCloseBehaviorChange(saved.closeBehavior);
    return saved;
  });

  // Synchronous on purpose: the renderer builds WebSocket URLs inside render
  // paths and cannot await (§5.2). Answers null (never the sidecar port) while
  // no relay is listening.
  ipcMain.on(IPC_CHANNELS.wsEndpoint, (event) => {
    event.returnValue = ctx.getWsRelay()?.endpoint ?? null;
  });

  ipcMain.handle(IPC_CHANNELS.checkForUpdates, () => ctx.updater.checkForUpdates());
  ipcMain.handle(IPC_CHANNELS.installUpdate, (event) =>
    ctx.updater.installShellUpdate(event.sender),
  );

  ipcMain.handle(IPC_CHANNELS.sessionRegister, (_event, accessToken: unknown): Promise<boolean> => {
    if (!isUsableAccessToken(accessToken)) return Promise.resolve(false);
    return ctx.getDeviceSession()?.register(accessToken) ?? Promise.resolve(false);
  });

  ipcMain.handle(IPC_CHANNELS.sessionRenew, (): Promise<IssuedSession | null> => {
    return ctx.getDeviceSession()?.renew() ?? Promise.resolve(null);
  });

  ipcMain.handle(IPC_CHANNELS.sessionRevoke, (_event, accessToken: unknown): Promise<boolean> => {
    if (!isUsableAccessToken(accessToken)) return Promise.resolve(false);
    return ctx.getDeviceSession()?.revoke(accessToken) ?? Promise.resolve(false);
  });

  // The page reports its theme so the native controls follow it; window buttons
  // themselves are native and never cross this bridge. The preference is also
  // the device setting the next Early Window paints from — the splash cannot
  // read the Dashboard's localStorage.
  ipcMain.on(IPC_CHANNELS.windowChromeTheme, (event, theme: unknown) => {
    const parsed = parseWindowChromeTheme(theme);
    // The Live Control capsule has no native buttons to theme.
    if (!parsed || ctx.isLiveControl(event.sender)) return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) applyWindowChromeTheme(win, parsed);
    const settingsStore = ctx.getSettingsStore();
    if (parsed.scheme && settingsStore.load().themeBackground !== parsed.scheme) {
      settingsStore.save({ themeBackground: parsed.scheme });
    }
  });
}
