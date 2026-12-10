import { request } from "../request";

export interface RemoteBrowserBookmark {
  url: string;
  title: string;
}

export interface SidebarNavGroupPref {
  id: string;
  name?: string | null;
}

export interface SidebarNavItemPref {
  key: string;
  group?: string | null;
  hidden?: boolean;
}

export interface SidebarNavLayoutPref {
  groups: SidebarNavGroupPref[];
  items: SidebarNavItemPref[];
}

export interface UserPreferences {
  locale: string;
  remote_browser_bookmarks: RemoteBrowserBookmark[];
  preferred_model: string | null;
  model_reasoning: Record<
    string,
    { mode: "auto" | "enabled" | "disabled"; effort?: string | null }
  >;
  sidebar_nav?: SidebarNavLayoutPref | null;
  /** True once the user finished or skipped the welcome guide. */
  onboarding_completed?: boolean;
  /**
   * Composer send shortcut: ``enter`` sends on Enter, ``ctrl_enter`` sends on
   * Ctrl/Cmd+Enter and keeps Enter as a newline.
   */
  send_key?: SendKeyMode;
}

export type SendKeyMode = "enter" | "ctrl_enter";

export type PatchPreferencesBody = {
  locale?: string;
  remote_browser_bookmarks?: RemoteBrowserBookmark[];
  preferred_model?: string | null;
  model_reasoning?: UserPreferences["model_reasoning"];
  sidebar_nav?: SidebarNavLayoutPref | null;
  onboarding_completed?: boolean;
  send_key?: SendKeyMode;
};

export const preferencesApi = {
  get: () => request<UserPreferences>("/preferences"),

  patch: (body: PatchPreferencesBody) =>
    request<UserPreferences>("/preferences", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  setLocale: (locale: string) =>
    request<UserPreferences>("/preferences", {
      method: "PATCH",
      body: JSON.stringify({ locale }),
    }),
};
