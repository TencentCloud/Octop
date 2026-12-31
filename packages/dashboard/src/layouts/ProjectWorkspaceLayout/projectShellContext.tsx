import { createContext, useContext, type ReactNode } from "react";
import type {
  WorkspaceThreadItem,
  WorkspaceTreeItem,
} from "../../api/modules/workspaces";

export interface ProjectShellContextValue {
  sidebarCollapsed: boolean;
  isMobile: boolean;
  reserveTrafficLightBand: boolean;
  workspaces: WorkspaceTreeItem[];
  workspacesLoading?: boolean;
  agentThreads: Record<string, WorkspaceThreadItem[]>;
  ungroupedThreads: WorkspaceThreadItem[];
  activeWorkspace: WorkspaceTreeItem | null;
  activeWorkspaceSuffix: string;
  overviewOpen: boolean;
  chatColumnMaxWidth: number;
  bottomTerminalOpen: boolean;
  bottomTerminalHeight: number;
  onExpandSidebar: () => void;
  onOpenMobileSidebar: () => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onNewChat: () => void;
  onOpenSearch: () => void;
  onSetOverviewOpen: (open: boolean) => void;
  onToggleOverview: () => void;
  onChatColumnMaxWidthChange: (width: number) => void;
  onSelectThread: (thread: WorkspaceThreadItem) => void;
  onToggleBottomTerminal: () => void;
  onCloseBottomTerminal: () => void;
  onBottomTerminalHeightChange: (height: number) => void;
  onOpenWorkspaceFiles: (workspaceId: string) => void;
  onOpenWorkspaceGit: (workspaceId: string) => void;
  onOpenWorkspaceGitHistory: (workspaceId: string) => void;
  onSetActiveWorkspaceId?: (workspaceId: string | null) => void;
}

const ProjectShellContext = createContext<ProjectShellContextValue | null>(
  null,
);

export function ProjectShellProvider({
  value,
  children,
}: {
  value: ProjectShellContextValue;
  children: ReactNode;
}) {
  return (
    <ProjectShellContext.Provider value={value}>
      {children}
    </ProjectShellContext.Provider>
  );
}

export function useProjectShell(): ProjectShellContextValue | null {
  return useContext(ProjectShellContext);
}
