import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import {
  IPC_CHANNELS,
  type ClientSettings,
  type IssuedSession,
  type LiveControlShortcut,
  type PlatformInfo,
  type ShellUpdateProgress,
  type StarProbe,
  type StarResult,
  type UpdateCheckResult,
  type WindowChromeTheme,
  type WsRelayEndpoint,
} from "../shared/ipc-contract";

/**
 * Minimal, typed bridge exposed to the sandboxed renderer as ``window.octopDesktop``.
 * No raw ipcRenderer, no file system, no shell execution, no arbitrary URLs.
 */

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

/**
 * Read once and memoise: the relay binds before the window loads, so the value
 * cannot change during a launch, and URL builders call this from render paths
 * where awaiting is not an option.
 */
let wsEndpointCache: WsRelayEndpoint | null | undefined;

// Transient user activation alone may come from an unrelated click in chat.
// Gate the bridge on the native click (including keyboard activation) of
// the dedicated Star button in this isolated preload world.
let starClick = false;
if (typeof window !== "undefined") {
  window.addEventListener("click", (event) => {
    starClick = event.isTrusted && event.target instanceof Element &&
      Boolean(event.target.closest('button[data-octop-star-action="submit"]'));
    if (starClick) setTimeout(() => { starClick = false; }, 0);
  }, true);
}

const bridge = {
  githubStar: {
    check(): Promise<StarProbe> {
      return ipcRenderer.invoke(IPC_CHANNELS.githubStarCheck);
    },
    star(ticket: string): Promise<StarResult> {
      if (!starClick || !navigator.userActivation?.isActive) return Promise.resolve("unknown");
      starClick = false;
      return ipcRenderer.invoke(IPC_CHANNELS.githubStarSubmit, ticket);
    },
  },
  getPlatformInfo(): Promise<PlatformInfo> {
    return ipcRenderer.invoke(IPC_CHANNELS.getPlatformInfo);
  },
  openDirectoryPicker(): Promise<string | null> {
    return ipcRenderer.invoke(IPC_CHANNELS.openDirectoryPicker);
  },
  openFilePicker(): Promise<string | null> {
    return ipcRenderer.invoke(IPC_CHANNELS.openFilePicker);
  },
  onBackendReady(callback: (ready: { ok: boolean }) => void): () => void {
    return subscribe(IPC_CHANNELS.onBackendReady, callback);
  },
  /**
   * Report the page theme so the *native* window controls (traffic lights,
   * Windows caption buttons) match it. Linux draws its own square buttons and
   * drives them through ``windowControls``.
   */
  setWindowChrome(theme: WindowChromeTheme): void {
    ipcRenderer.send(IPC_CHANNELS.windowChromeTheme, theme);
  },
  /**
   * Linux caption buttons. The shell ignores these on macOS and Windows, where
   * the buttons stay native.
   */
  windowControls: {
    minimize(): void {
      ipcRenderer.send(IPC_CHANNELS.windowMinimize);
    },
    toggleMaximize(): void {
      ipcRenderer.send(IPC_CHANNELS.windowToggleMaximize);
    },
    close(): void {
      ipcRenderer.send(IPC_CHANNELS.windowClose);
    },
    isMaximized(): Promise<boolean> {
      return ipcRenderer.invoke(IPC_CHANNELS.windowIsMaximized);
    },
    onMaximizedChange(callback: (maximized: boolean) => void): () => void {
      return subscribe(IPC_CHANNELS.windowMaximized, callback);
    },
  },
  /**
   * Windows draws no native menu bar under the transparent caption, so the
   * page draws the titles and the submenus, then asks the shell to run a command.
   */
  windowsMenu: {
    model(): Promise<{
      titles: string[];
      menus: Array<Array<{ kind: "separator" } | { kind: "command"; id: string; label: string; accelerator: string | null }>>;
    } | null> {
      return ipcRenderer.invoke(IPC_CHANNELS.windowsMenuModel);
    },
    invoke(id: string): Promise<void> {
      return ipcRenderer.invoke(IPC_CHANNELS.windowsMenuInvoke, id);
    },
  },
  /**
   * Full screen hides the macOS traffic lights, so the page stops reserving
   * room for them. Fires only on change; the app never starts full screen.
   */
  onWindowFullscreenChange(callback: (fullscreen: boolean) => void): () => void {
    return subscribe(IPC_CHANNELS.windowChromeFullscreen, callback);
  },
  clientSettings: {
    get(): Promise<ClientSettings> {
      return ipcRenderer.invoke(IPC_CHANNELS.clientSettingsGet);
    },
    set(patch: Partial<ClientSettings>): Promise<ClientSettings> {
      return ipcRenderer.invoke(IPC_CHANNELS.clientSettingsSet, patch);
    },
  },
  /**
   * Where to dial WebSockets (§5.2). ``null`` when the shell has no relay, in
   * which case the Dashboard keeps deriving the address from the page origin.
   */
  wsEndpoint(): WsRelayEndpoint | null {
    if (wsEndpointCache === undefined) {
      wsEndpointCache = (ipcRenderer.sendSync(IPC_CHANNELS.wsEndpoint) as WsRelayEndpoint | null) ?? null;
    }
    return wsEndpointCache;
  },
  checkForUpdates(): Promise<UpdateCheckResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.checkForUpdates);
  },
  installUpdate(): Promise<void> {
    return ipcRenderer.invoke(IPC_CHANNELS.installUpdate);
  },
  /** Download, service-exit, and handoff progress for the settings page. */
  onUpdateProgress(callback: (progress: ShellUpdateProgress) => void): () => void {
    return subscribe(IPC_CHANNELS.updateProgress, callback);
  },
  /** The Live Control capsule window. ``toggle`` works from any page. */
  liveControl: {
    toggle(): void {
      ipcRenderer.send(IPC_CHANNELS.liveControlToggle);
    },
    hide(): void {
      ipcRenderer.send(IPC_CHANNELS.liveControlHide);
    },
    resize(height: number): void {
      ipcRenderer.send(IPC_CHANNELS.liveControlResize, height);
    },
    releaseFocus(): void {
      ipcRenderer.send(IPC_CHANNELS.liveControlReleaseFocus);
    },
    openInApp(path: string): void {
      ipcRenderer.send(IPC_CHANNELS.liveControlOpenInApp, path);
    },
    onShown(callback: () => void): () => void {
      return subscribe(IPC_CHANNELS.liveControlShown, callback);
    },
    onHidden(callback: () => void): () => void {
      return subscribe(IPC_CHANNELS.liveControlHidden, callback);
    },
    onOpenInApp(callback: (path: string) => void): () => void {
      return subscribe(IPC_CHANNELS.liveControlOpenInApp, callback);
    },
    shortcut(): Promise<LiveControlShortcut> {
      return ipcRenderer.invoke(IPC_CHANNELS.liveControlShortcutGet);
    },
    setShortcut(accelerator: string): Promise<LiveControlShortcut> {
      return ipcRenderer.invoke(IPC_CHANNELS.liveControlShortcutSet, accelerator);
    },
  },
  /**
   * Device session (§7 accounts). The renderer can ask for a JWT, but the
   * credential behind it never crosses this bridge.
   */
  session: {
    register(accessToken: string): Promise<boolean> {
      return ipcRenderer.invoke(IPC_CHANNELS.sessionRegister, accessToken);
    },
    renew(): Promise<IssuedSession | null> {
      return ipcRenderer.invoke(IPC_CHANNELS.sessionRenew);
    },
    revoke(accessToken: string): Promise<boolean> {
      return ipcRenderer.invoke(IPC_CHANNELS.sessionRevoke, accessToken);
    },
  },
} as const;

export type OctopDesktopBridge = typeof bridge;

contextBridge.exposeInMainWorld("octopDesktop", bridge);

// The failure page's Retry lives in this same window (the splash is not a
// second BrowserWindow). Restart stays off `octopDesktop`. The channel string
// matches `EARLY_IPC.restart`; importing that module would split this preload.
contextBridge.exposeInMainWorld("octopShell", {
  restart(): void {
    ipcRenderer.send("octop:early-restart");
  },
});
