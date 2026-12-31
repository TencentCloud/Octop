import type { LayoutMode } from "./layoutModeStorage";

export const CHAT_HISTORY_RAIL_ID = "octop-chat-history-rail";
export const OPEN_PROJECT_SIDEBAR_EVENT = "octop:open-project-sidebar";
export const TOGGLE_PROJECT_SIDEBAR_EVENT = "octop:toggle-project-sidebar";

export const CLASSIC_CHAT_BASE_PATH = "/chat";
export const SESSION_BASE_PATH = "/session";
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

export function sessionPath(threadId: string): string {
  return `${SESSION_BASE_PATH}/${encodeURIComponent(threadId)}`;
}

export function projectPath(workspaceId: string): string {
  return `${PROJECTS_BASE_PATH}/${encodeURIComponent(projectKeyFromWorkspaceId(workspaceId))}`;
}

export function expertChatPath(agentId: string): string {
  return `${EXPERTS_BASE_PATH}/${encodeURIComponent(agentId)}`;
}

export function isClassicChatPath(pathname: string): boolean {
  return (
    pathname === CLASSIC_CHAT_BASE_PATH ||
    pathname.startsWith(`${CLASSIC_CHAT_BASE_PATH}/`)
  );
}

export function isSessionPath(pathname: string): boolean {
  return (
    pathname === SESSION_BASE_PATH ||
    pathname.startsWith(`${SESSION_BASE_PATH}/`)
  );
}

export function isProjectRoutePath(pathname: string): boolean {
  return pathname.startsWith(`${PROJECTS_BASE_PATH}/`);
}

export function isExpertChatPath(pathname: string): boolean {
  return pathname.startsWith(`${EXPERTS_BASE_PATH}/`);
}

export function isMinimalChatPath(pathname: string): boolean {
  return (
    isSessionPath(pathname) ||
    isProjectRoutePath(pathname) ||
    isExpertChatPath(pathname)
  );
}

export function isChatPath(pathname: string): boolean {
  return isClassicChatPath(pathname) || isMinimalChatPath(pathname);
}

export function resolveProjectLayoutMode(
  pathname: string,
  layoutMode: LayoutMode,
): boolean {
  if (isMinimalChatPath(pathname)) return true;
  if (isClassicChatPath(pathname)) return false;
  return layoutMode === "project";
}

export function chatBasePathForLayout(isProjectLayout: boolean): string {
  return isProjectLayout ? SESSION_BASE_PATH : CLASSIC_CHAT_BASE_PATH;
}

export { isGroupedNavKey as isSettingsPaneNavKey } from "./sidebarNav";
