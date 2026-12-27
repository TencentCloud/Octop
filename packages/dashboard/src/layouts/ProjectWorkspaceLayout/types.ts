import type {
  WorkspaceRecord,
  WorkspaceThreadItem,
  WorkspaceTreeItem,
} from "../../api/modules/workspaces";

export type { WorkspaceRecord, WorkspaceThreadItem, WorkspaceTreeItem };

export interface ProjectUiPrefs {
  expandedIds: string[];
  ungroupedExpanded: boolean;
  sidebarCollapsed: boolean;
  activeWorkspaceId: string | null;
  lastAgentByWorkspace: Record<string, string>;
}

export const WORKSPACE_CHANGED_EVENT = "octop:workspaces-changed";
export const WORKSPACE_OPEN_DOCK_EVENT = "octop:workspace-open-dock";

export interface OpenWorkspaceDockDetail {
  tab: "files" | "git" | "terminal";
  workspaceId: string;
}
