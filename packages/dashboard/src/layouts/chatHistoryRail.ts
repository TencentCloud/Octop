import type { LayoutMode } from "./layoutModeStorage";

export const CHAT_HISTORY_RAIL_ID = "octop-chat-history-rail";
export const OPEN_PROJECT_SIDEBAR_EVENT = "octop:open-project-sidebar";
export const TOGGLE_PROJECT_SIDEBAR_EVENT = "octop:toggle-project-sidebar";

export const CHATS_BASE_PATH = "/chat";
export const PROJECTS_BASE_PATH = "/projects";
export const EXPERTS_BASE_PATH = "/experts";

/**
 * Strip the internal `ws_` prefix from a workspace id for cleaner URLs.
 */
export function projectKeyFromWorkspaceId(workspaceId: string): string {
  return workspaceId.startsWith("ws_") ? workspaceId.slice(3) : workspaceId;
}

/**
 * Restore the internal `ws_` prefix from a URL `:projectKey` segment.
 */
export function workspaceIdFromProjectKey(projectKey: string): string {
  return projectKey.startsWith("ws_") ? projectKey : `ws_${projectKey}`;
}

export function chatThreadPath(threadId: string): string {
  return `${CHATS_BASE_PATH}/${encodeURIComponent(threadId)}`;
}

export function projectPath(workspaceId: string): string {
  return `${PROJECTS_BASE_PATH}/${encodeURIComponent(projectKeyFromWorkspaceId(workspaceId))}`;
}

export function expertChatPath(agentId: string): string {
  return `${EXPERTS_BASE_PATH}/${encodeURIComponent(agentId)}`;
}

export function isChatsPath(pathname: string): boolean {
  return (
    pathname === CHATS_BASE_PATH || pathname.startsWith(`${CHATS_BASE_PATH}/`)
  );
}

export function isProjectRoutePath(pathname: string): boolean {
  return pathname.startsWith(`${PROJECTS_BASE_PATH}/`);
}

export function isExpertChatPath(pathname: string): boolean {
  return pathname.startsWith(`${EXPERTS_BASE_PATH}/`);
}

export function isChatPath(pathname: string): boolean {
  return (
    isChatsPath(pathname) ||
    isProjectRoutePath(pathname) ||
    isExpertChatPath(pathname)
  );
}

export function resolveProjectLayoutMode(
  _pathname: string,
  layoutMode: LayoutMode,
): boolean {
  return layoutMode === "project";
}

export function chatBasePathForLayout(_isProjectLayout?: boolean): string {
  return CHATS_BASE_PATH;
}

export { isGroupedNavKey as isSettingsPaneNavKey } from "./sidebarNav";
