import { request } from "../request";

export type ExtensionNavGroup = "top" | "settings" | "control" | "admin";

export interface ExtensionNavItem {
  key: string;
  path: string;
  label: string;
  labels?: Record<string, string>;
  icon?: string;
  group?: ExtensionNavGroup;
  full_page?: boolean;
  order?: number;
  badge?: string;
}

/** Custom window event dispatched when an extension changes its nav config. */
export const EXTENSION_NAV_UPDATED_EVENT = "octop:extension-nav-updated";

export const extensionsApi = {
  getNavItems: () =>
    request<{ items: ExtensionNavItem[] }>("/extensions/nav").then(
      (res) => res.items ?? [],
    ),
};
