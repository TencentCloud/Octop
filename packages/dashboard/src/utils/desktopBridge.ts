/**
 * Typed access to the Electron shell bridge injected by the desktop preload as
 * ``window.octopDesktop``. In a browser (server mode) this is absent, so the
 * Dashboard falls back to its existing Python self-update flow.
 */

export interface DesktopClientSettings {
  launchAtLogin: boolean;
  closeBehavior: "quit" | "tray";
  themeBackground: "system" | "light" | "dark";
  stableOnly: boolean;
  /** Absent on a shell from before Live Control. */
  liveControlShortcut?: string;
}

export type DesktopUpdatePhase =
  | "downloading"
  | "stopping"
  | "installing"
  | "error";

/** Shell upgrade progress. Older shells omit ``onUpdateProgress``. */
export interface DesktopUpdateProgress {
  phase: DesktopUpdatePhase;
  /** 0–100, or null when the phase has no quantity. */
  percent: number | null;
}

export interface DesktopUpdateCheckResult {
  status: "update-available" | "up-to-date" | "error";
  currentVersion: string;
  latestVersion: string | null;
  error: string | null;
}

export interface DesktopPlatformInfo {
  platform: "darwin" | "win32" | "linux";
  arch: string;
  isDesktop: true;
}

/**
 * Theme for the *native* window controls the shell keeps (macOS traffic lights,
 * Windows caption buttons). `scheme` is the user's preference, so "system" keeps
 * following the OS instead of pinning today's answer.
 */
export interface DesktopWindowChromeTheme {
  mode: "light" | "dark";
  scheme?: "system" | "light" | "dark";
}

export interface WindowsMenuCommand {
  kind: "command";
  id: string;
  label: string;
  accelerator: string | null;
}

export interface WindowsMenuSeparator {
  kind: "separator";
}

export type WindowsMenuEntry = WindowsMenuCommand | WindowsMenuSeparator;

export interface WindowsMenuModel {
  titles: string[];
  menus: WindowsMenuEntry[][];
}

/**
 * A JWT minted by the shell from its stored device credential. The credential
 * itself never crosses the bridge.
 */
export interface DesktopIssuedSession {
  access_token: string;
  expires_in: number;
}

export interface DesktopSessionBridge {
  /** Bind the credential to the signed-in user; false when the shell refused. */
  register(accessToken: string): Promise<boolean>;
  /** Mint a fresh JWT, or null when this install has no usable credential. */
  renew(): Promise<DesktopIssuedSession | null>;
  /** Forget this install's credential. */
  revoke(accessToken: string): Promise<boolean>;
}

export type StarProbe =
  | { kind: "already_starred" }
  | { kind: "can_star"; login: string; ticket: string }
  | { kind: "web" };

export interface LiveControlShortcut {
  /** Electron accelerator; empty when the shortcut is turned off. */
  accelerator: string;
  /** False when another app already owns the combination. */
  registered: boolean;
}

/** The Live Control capsule: a small window floating above every app. */
export interface DesktopLiveControlBridge {
  /** Show the capsule, or hide it when it is on screen. */
  toggle(): void;
  hide(): void;
  /** Fit the window to the page. The first call also reveals it. */
  resize(height: number): void;
  /** Give keyboard focus back to the app being operated. */
  releaseFocus(): void;
  /** Open a Dashboard path in the main window. */
  openInApp(path: string): void;
  onShown(callback: () => void): () => void;
  onHidden(callback: () => void): () => void;
  onOpenInApp(callback: (path: string) => void): () => void;
  shortcut(): Promise<LiveControlShortcut>;
  setShortcut(accelerator: string): Promise<LiveControlShortcut>;
}

export interface OctopDesktopBridge {
  /** Absent on a shell from before Live Control. */
  liveControl?: DesktopLiveControlBridge;
  githubStar?: {
    check(): Promise<StarProbe>;
    star(ticket: string): Promise<"starred" | "account_changed" | "unknown">;
  };
  session?: DesktopSessionBridge;
  /**
   * Where to dial WebSockets (§5.2). Absent on an older shell, and null when the
   * relay could not bind — both mean "derive the address from the page origin".
   */
  wsEndpoint?(): { baseUrl: string; token: string } | null;
  getPlatformInfo(): Promise<DesktopPlatformInfo>;
  openDirectoryPicker(): Promise<string | null>;
  openFilePicker(): Promise<string | null>;
  onBackendReady(callback: (ready: { ok: boolean }) => void): () => void;
  /**
   * Tell the shell what the page looks like so its native window controls match.
   * macOS and Windows keep native buttons. Linux draws square ones and drives
   * them through ``windowControls``.
   */
  setWindowChrome(theme: DesktopWindowChromeTheme): void;
  /**
   * Linux caption buttons. Absent on a shell from before this handshake.
   * macOS and Windows ignore the calls.
   */
  windowControls?: {
    minimize(): void;
    toggleMaximize(): void;
    close(): void;
    isMaximized(): Promise<boolean>;
    onMaximizedChange(callback: (maximized: boolean) => void): () => void;
  };
  /**
   * Windows caption overlay hides the native menu bar. The page draws the
   * titles and the submenus, then asks the shell to run the chosen command.
   */
  windowsMenu?: {
    model(): Promise<WindowsMenuModel | null>;
    invoke(id: string): Promise<void>;
  };
  /**
   * macOS hides the traffic lights in full screen; the page then stops
   * reserving room for them. Fires only on change.
   */
  onWindowFullscreenChange?(
    callback: (fullscreen: boolean) => void,
  ): () => void;
  clientSettings: {
    get(): Promise<DesktopClientSettings>;
    set(patch: Partial<DesktopClientSettings>): Promise<DesktopClientSettings>;
  };
  checkForUpdates(): Promise<DesktopUpdateCheckResult>;
  /** Start the shell install. Takes no arguments; the page confirms first. */
  installUpdate(): Promise<void>;
  /**
   * Download, service-exit, and handoff progress. Absent on a shell from
   * before this event; the page then keeps working without a bar.
   */
  onUpdateProgress?(
    callback: (progress: DesktopUpdateProgress) => void,
  ): () => void;
}

declare global {
  interface Window {
    octopDesktop?: OctopDesktopBridge;
  }
}

export function isDesktopShell(): boolean {
  return (
    typeof window !== "undefined" && typeof window.octopDesktop !== "undefined"
  );
}

/**
 * Electron on Linux. The page draws square caption buttons there; macOS and
 * Windows keep the native ones. A Linux browser has no shell bridge.
 */
export function isLinuxDesktopShell(
  userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
): boolean {
  return (
    isDesktopShell() && /Linux/.test(userAgent) && !/Android/.test(userAgent)
  );
}

export function getDesktopBridge(): OctopDesktopBridge | null {
  return isDesktopShell() ? window.octopDesktop! : null;
}
