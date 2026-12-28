export const CHAT_HISTORY_RAIL_ID = "octop-chat-history-rail";
export const OPEN_PROJECT_SIDEBAR_EVENT = "octop:open-project-sidebar";
export const TOGGLE_PROJECT_SIDEBAR_EVENT = "octop:toggle-project-sidebar";

export function isChatPath(pathname: string): boolean {
  return pathname === "/chat" || pathname.startsWith("/chat/");
}

export { isGroupedNavKey as isSettingsPaneNavKey } from "./sidebarNav";
