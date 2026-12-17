import { Typography } from "@/ui";

import { deriveActiveTabUrl } from "../../../hooks/useBrowserViewController";

export const INSTALL_PROGRESS_CLASS =
  "flex w-[min(520px,92%)] flex-col items-center justify-center gap-4 px-5 py-6";
export const INSTALL_PROGRESS_TITLE_CLASS =
  "text-center text-[15px] font-semibold text-foreground";
export const INSTALL_LOG_CLASS =
  "max-h-70 w-full overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-card px-3 py-2.5 font-mono text-xs leading-normal text-muted-foreground";
export const CONTROLS_SECTION_CLASS = "flex flex-col gap-2";
export const CONTROLS_LABEL_CLASS = "text-xs text-muted-foreground";

export const { Text } = Typography;

export interface BrowserTab {
  idx: number;
  id: number | string;
  url: string;
  title: string;
  active: boolean;
}

export interface ViewSession {
  id: string;
  url: string;
  tabs: BrowserTab[];
}

export interface EnvStatus {
  playwright: boolean;
  browsers_ok: boolean;
  harness_browser: boolean;
  /** True when Playwright-managed Chromium dirs exist (uninstall target). */
  playwright_chromium?: boolean;
  chrome_path?: string | null;
  /** "system" | "playwright" when browsers_ok */
  chrome_source?: "system" | "playwright" | null;
  error: string | null;
  /** Image shipped Chromium; the user has not confirmed enablement. */
  needs_enable?: boolean;
}

export type InstallPhase =
  | "idle"
  | "installing"
  | "install_success"
  | "install_failed";

export const REFRESH_STORAGE_KEY = "octop:remote-browser:refresh-interval";
export const PROFILE_STORAGE_KEY = "octop:remote-browser:harness-profile";
export const LEGACY_SESSION_STORAGE_KEY = "octop:remote-browser:session-id";
/** Whether the user left the remote-browser stream open last time. */
export const STREAM_ACTIVE_KEY = "octop:remote-browser:stream-active";
export const DEFAULT_REFRESH_INTERVAL = 500;
export const DEFAULT_START_URL = "https://cloud.tencent.com";
export const BROWSER_AI_PANEL_KEY = "octop:remote-browser:ai-panel-open";
export const BROWSER_AI_PLACEMENT_KEY = "octop:remote-browser:ai-placement";

export function profileStorageKey(userId?: number): string {
  return userId == null
    ? PROFILE_STORAGE_KEY
    : `${PROFILE_STORAGE_KEY}:${userId}`;
}

export function persistProfile(profile: string, userId?: number) {
  try {
    localStorage.setItem(profileStorageKey(userId), profile);
    localStorage.removeItem(LEGACY_SESSION_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function readStreamActive(): boolean {
  try {
    return localStorage.getItem(STREAM_ACTIVE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setStreamActive(active: boolean) {
  try {
    if (active) {
      localStorage.setItem(STREAM_ACTIVE_KEY, "1");
    } else {
      localStorage.removeItem(STREAM_ACTIVE_KEY);
    }
  } catch {
    /* ignore */
  }
}

export function tabsFromStream(
  streamTabs: {
    id: number | string;
    url: string;
    title: string;
    active: boolean;
  }[],
): BrowserTab[] {
  return streamTabs.map((t, idx) => ({
    idx,
    id: t.id,
    url: t.url,
    title: t.title,
    active: t.active,
  }));
}

export function viewFromProfile(
  profileId: string,
  tabs: BrowserTab[],
): ViewSession {
  return {
    id: profileId,
    url: deriveActiveTabUrl(tabs),
    tabs,
  };
}
