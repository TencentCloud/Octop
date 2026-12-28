/**
 * Shared IPC contract between main and preload. The renderer only ever sees the
 * typed ``window.octopDesktop`` bridge; raw ``ipcRenderer`` is never exposed.
 */

export interface ClientSettings {
  /** Launch at login / open at login. */
  launchAtLogin: boolean;
  /** Close-window behaviour: quit vs. keep in tray. */
  closeBehavior: "quit" | "tray";
  /**
   * Device light/dark preference shared with the Dashboard (`system` follows
   * the OS). The Early Window paints from this; the page reports changes back.
   */
  themeBackground: "system" | "light" | "dark";
  /** Whether the shell update check should follow the stable channel only. */
  stableOnly: boolean;
  /** System-wide shortcut for the Live Control capsule; empty turns it off. */
  liveControlShortcut: string;
}

export interface LiveControlShortcut {
  /** Electron accelerator; empty when the shortcut is turned off. */
  accelerator: string;
  /** False when another app already owns the combination. */
  registered: boolean;
}

export interface PlatformInfo {
  platform: "darwin" | "win32" | "linux";
  arch: string;
  isDesktop: true;
}

export type ShellUpdatePhase = "downloading" | "stopping" | "installing" | "error";

/** Progress for the settings page. The taskbar still mirrors the download. */
export interface ShellUpdateProgress {
  phase: ShellUpdatePhase;
  /** 0–100 while a phase is moving; null when the phase has no quantity. */
  percent: number | null;
}

export interface UpdateCheckResult {
  status: "update-available" | "up-to-date" | "error";
  currentVersion: string;
  latestVersion: string | null;
  error: string | null;
}

/** A JWT minted by the shell from the stored device credential. */
export interface IssuedSession {
  access_token: string;
  expires_in: number;
}

/**
 * Loopback WebSocket relay (§5.2). A custom scheme cannot carry a handshake,
 * so the page dials this instead of ``octop://app/api/…``.
 */
export interface WsRelayEndpoint {
  /** ``ws://127.0.0.1:<port>/<token>`` — append ``/api/…`` to it. */
  baseUrl: string;
  /** Random per-launch path segment; the relay refuses every other path. */
  token: string;
}

/** Theme for the *native* window controls (traffic lights / caption buttons). */
export interface WindowChromeTheme {
  /** Resolved mode the page is showing. */
  mode: "light" | "dark";
  /** The user's preference; kept so "system" keeps following the OS. */
  scheme?: "system" | "light" | "dark";
}

export type StarProbe =
  | { kind: "already_starred" }
  | { kind: "can_star"; login: string; ticket: string }
  | { kind: "web" };
export type StarResult = "starred" | "account_changed" | "unknown";

export const IPC_CHANNELS = {
  githubStarCheck: "octop:github-star:check",
  githubStarSubmit: "octop:github-star:submit",
  getPlatformInfo: "octop:get-platform-info",
  openDirectoryPicker: "octop:open-directory-picker",
  openFilePicker: "octop:open-file-picker",
  onBackendReady: "octop:backend-ready",
  updateProgress: "octop:update-progress",
  windowChromeTheme: "octop:window-chrome-theme",
  windowChromeFullscreen: "octop:window-chrome-fullscreen",
  clientSettingsGet: "octop:client-settings:get",
  clientSettingsSet: "octop:client-settings:set",
  wsEndpoint: "octop:ws-endpoint",
  checkForUpdates: "octop:check-for-updates",
  /** Page already confirmed. No arguments: the shell re-selects the release. */
  installUpdate: "octop:install-update",
  windowsMenuModel: "octop:windows-menu:model",
  windowsMenuInvoke: "octop:windows-menu:invoke",
  /** Linux square caption buttons. No-op on the other platforms. */
  windowMinimize: "octop:window-minimize",
  windowToggleMaximize: "octop:window-toggle-maximize",
  windowClose: "octop:window-close",
  windowIsMaximized: "octop:window-is-maximized",
  windowMaximized: "octop:window-maximized",
  sessionRegister: "octop:session:register",
  sessionRenew: "octop:session:renew",
  sessionRevoke: "octop:session:revoke",
  liveControlToggle: "octop:live-control:toggle",
  liveControlHide: "octop:live-control:hide",
  /** Page height in CSS pixels. The first one also shows the window. */
  liveControlResize: "octop:live-control:resize",
  liveControlReleaseFocus: "octop:live-control:release-focus",
  /** Capsule asks for a Dashboard path; the shell forwards it to the main window. */
  liveControlOpenInApp: "octop:live-control:open-in-app",
  liveControlShown: "octop:live-control:shown",
  liveControlHidden: "octop:live-control:hidden",
  liveControlShortcutGet: "octop:live-control:shortcut-get",
  liveControlShortcutSet: "octop:live-control:shortcut-set",
} as const;
