import { createContext, useContext, type ReactNode } from "react";
import type { WorkspaceTreeItem } from "../../api/modules/workspaces";

export interface ProjectShellContextValue {
  sidebarCollapsed: boolean;
  isMobile: boolean;
  reserveTrafficLightBand: boolean;
  activeWorkspace: WorkspaceTreeItem | null;
  activeWorkspaceSuffix: string;
  bottomTerminalOpen: boolean;
  bottomTerminalHeight: number;
  onExpandSidebar: () => void;
  onOpenMobileSidebar: () => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onNewChat: () => void;
  onOpenSearch: () => void;
  onToggleBottomTerminal: () => void;
  onCloseBottomTerminal: () => void;
  onBottomTerminalHeightChange: (height: number) => void;
  onOpenWorkspaceFiles: (workspaceId: string) => void;
  onOpenWorkspaceGit: (workspaceId: string) => void;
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
