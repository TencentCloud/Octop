import type {
  WorkspaceRecord,
  WorkspaceThreadItem,
  WorkspaceTreeItem,
} from "../../api/modules/workspaces";

export type { WorkspaceRecord, WorkspaceThreadItem, WorkspaceTreeItem };

export type ProjectThreadSort = "recent" | "title";
export type ProjectSidebarView = "projects" | "activity";

export const PROJECT_SIDEBAR_DEFAULT_WIDTH = 268;
export const PROJECT_SIDEBAR_MIN_WIDTH = 220;
export const PROJECT_SIDEBAR_MAX_WIDTH = 380;

export const PROJECT_BOTTOM_TERMINAL_DEFAULT_HEIGHT = 240;
export const PROJECT_BOTTOM_TERMINAL_MIN_HEIGHT = 140;
export const PROJECT_BOTTOM_TERMINAL_MAX_HEIGHT = 560;

export const PROJECT_CHAT_COLUMN_DEFAULT_WIDTH = 900;
export const PROJECT_CHAT_COLUMN_MIN_WIDTH = 640;
export const PROJECT_CHAT_COLUMN_MAX_WIDTH = 1280;

export interface ProjectUiPrefs {
  expandedIds: string[];
  expandedBotIds: string[];
  botsSectionExpanded: boolean;
  ungroupedExpanded: boolean;
  projectsSectionExpanded: boolean;
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  sidebarView: ProjectSidebarView;
  overviewOpen: boolean;
  chatColumnMaxWidth: number;
  bottomTerminalOpen: boolean;
  bottomTerminalHeight: number;
  threadSort: ProjectThreadSort;
  onlyActiveThreads: boolean;
  activeWorkspaceId: string | null;
  lastAgentByWorkspace: Record<string, string>;
}

export const WORKSPACE_CHANGED_EVENT = "octop:workspaces-changed";
export const WORKSPACE_OPEN_DOCK_EVENT = "octop:workspace-open-dock";

export interface OpenWorkspaceDockDetail {
  tab: "files" | "git" | "gitHistory" | "terminal" | "browser";
  workspaceId: string;
}
