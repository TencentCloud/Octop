import type { LayoutMode } from "./layoutModeStorage";

export const CHAT_HISTORY_RAIL_ID = "octop-chat-history-rail";
export const OPEN_PROJECT_SIDEBAR_EVENT = "octop:open-project-sidebar";
export const TOGGLE_PROJECT_SIDEBAR_EVENT = "octop:toggle-project-sidebar";

export const CLASSIC_CHAT_BASE_PATH = "/chat";
export const PROJECT_BASE_PATH = "/projects";

export function isClassicChatPath(pathname: string): boolean {
  return pathname === "/chat" || pathname.startsWith("/chat/");
}

export function isProjectPath(pathname: string): boolean {
  return pathname === "/projects" || pathname.startsWith("/projects/");
}

export function isChatPath(pathname: string): boolean {
  return isClassicChatPath(pathname) || isProjectPath(pathname);
}

export function resolveProjectLayoutMode(
  pathname: string,
  layoutMode: LayoutMode,
): boolean {
  if (isProjectPath(pathname)) return true;
  if (isClassicChatPath(pathname)) return false;
  return layoutMode === "project";
}

export function chatBasePathForLayout(isProjectLayout: boolean): string {
  return isProjectLayout ? PROJECT_BASE_PATH : CLASSIC_CHAT_BASE_PATH;
}

export { isGroupedNavKey as isSettingsPaneNavKey } from "./sidebarNav";
